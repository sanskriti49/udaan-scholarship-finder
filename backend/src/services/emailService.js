import nodemailer from "nodemailer";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import NotificationLog from "../models/NotificationLog.js";
import { renderEmail } from "./emailTemplates.js";
import { frontendAddress, isProduction } from "../config/environment.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ART_DIR = path.resolve(__dirname, "../assets/email");

const CANDIDATE_PATHS = [
	path.resolve(__dirname, "../../../frontend/src/assets/images/logo.png"),
	path.resolve(__dirname, "../../frontend/src/assets/images/logo.png"),
	path.resolve(process.cwd(), "frontend/src/assets/images/logo.png"),
	path.resolve(process.cwd(), "../frontend/src/assets/images/logo.png"),
	process.env.LOGO_PATH,
].filter(Boolean);

const RESOLVED_LOGO_PATH =
	CANDIDATE_PATHS.find((p) => fs.existsSync(p)) || null;

if (RESOLVED_LOGO_PATH) {
	console.log(`[EmailService] Logo found: ${RESOLVED_LOGO_PATH}`);
} else {
	console.warn(
		"[EmailService] Logo file not found. Ensure path to frontend logo.png is valid.",
	);
}

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";
/** Splits "Udaan <hello@example.com>" into the parts an email API asks for. */
export function parseSender(text) {
	const named = String(text).match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
	return named ? { ...(named[1] ? { name: named[1] } : {}), email: named[2].trim() } : { email: String(text).trim() };
}

class EmailService {
	constructor() {
		this.last = { sentAt: null, failedAt: null };
		this.unreachableUntil = 0;
		this.transporter = null;
		this.isConfigured = false;
		this.init();
	}

	init() {
		const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = process.env;

		if (SMTP_HOST && SMTP_USER && SMTP_PASS) {
			try {
				const port = parseInt(SMTP_PORT, 10) || 587;
				this.transporter = nodemailer.createTransport({
					host: SMTP_HOST,
					port,
					secure: port === 465,
					// The default waits two minutes for a blocked port, which would hold up every alert behind it.
					connectionTimeout: 10000,
					greetingTimeout: 10000,
					socketTimeout: 20000,
					auth: {
						user: SMTP_USER,
						pass: SMTP_PASS,
					},
				});
				this.isConfigured = true;
				console.log(
					`[EmailService] Production SMTP transporter initialized (${SMTP_HOST}:${port}).`,
				);
			} catch (err) {
				console.error(
					"[EmailService] Failed initializing SMTP transport:",
					err.message,
				);
				this.transporter = null;
				this.isConfigured = false;
			}
		} else {
			console.log(
				process.env.BREVO_API_KEY ? process.env.EMAIL_FROM ? "[EmailService] Sending through the Brevo API." : "[EmailService] BREVO_API_KEY is set but EMAIL_FROM is not, so no email can be sent." : isProduction() ? "[EmailService] Email delivery is unavailable: neither BREVO_API_KEY nor SMTP is configured." : "[EmailService] Running in simulated mode (logs to database).",
			);
		}
	}

	/** Render's free plan blocks the usual SMTP ports, so an HTTPS service is used first when there is a key for one. */
	usesApi() { return Boolean(process.env.BREVO_API_KEY && process.env.EMAIL_FROM); }
	/** Whether emails really leave this server. */
	canSend() { return this.usesApi() || Boolean(this.isConfigured && this.transporter); }
	/** Whether an email can be handed over at all. During development it is only written to the log. */
	accepts() { return this.canSend() ? Date.now() >= this.unreachableUntil : !isProduction(); }
	/** A blocked port or a mail server that is down. Remembered for ten minutes, so students are told and not left waiting. */
	noteFailure(error) {
		this.last.failedAt = new Date();
		if (["ETIMEDOUT", "ESOCKET", "ECONNECTION", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "EDNS", "EAUTH"].includes(error?.code) || error?.permanent && error?.badKey) this.unreachableUntil = Date.now() + 10 * 60 * 1000;
	}
	noteSent() { this.last.sentAt = new Date(); this.unreachableUntil = 0; }
	/** Safe to show publicly: how email is sent and when it last worked, with no address or error text. */
	status() { return { configured: this.canSend(), reachable: this.canSend() && Date.now() >= this.unreachableUntil, via: this.usesApi() ? "api" : this.canSend() ? "smtp" : null, lastSentAt: this.last.sentAt, lastFailedAt: this.last.failedAt }; }

	async sendThroughApi({ from, to, subject, html }) {
		const response = await fetch(BREVO_URL, {
			method: "POST",
			headers: { "api-key": process.env.BREVO_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
			body: JSON.stringify({ sender: parseSender(from), to: String(to).split(",").map((email) => ({ email: email.trim() })), subject, htmlContent: html }),
			signal: AbortSignal.timeout(15000),
		});
		const body = await response.json().catch(() => ({}));
		if (!response.ok) throw Object.assign(new Error(`Email API answered ${response.status}: ${String(body.message || "no reason given").slice(0, 200)}`),
			// A refused key or address is refused again a second later. A busy service may not be.
			{ permanent: response.status < 500 && response.status !== 429, badKey: response.status === 401 || response.status === 403 });
		return { messageId: body.messageId };
	}

	/** Sends a finished message, for emails that do not use the student templates. */
	async deliver({ from, to, subject, html, text }) {
		const info = this.usesApi() ? await this.sendThroughApi({ from: process.env.EMAIL_FROM, to, subject, html }) : await this.transporter.sendMail({ from, to, subject, html, text });
		this.noteSent();
		return info;
	}

	async verifyConnection() {
		if (!this.isConfigured && process.env.SMTP_HOST) {
			this.init();
		}
		if (!this.transporter) return false;
		try {
			await this.transporter.verify();
			this.unreachableUntil = 0;
			console.log("[EmailService] SMTP connection verified successfully.");
			return true;
		} catch (err) {
			this.noteFailure(err);
			console.error(
				"[EmailService] SMTP connection verification failed:",
				err.message,
			);
			return false;
		}
	}

	renderTemplate(type, data) {
		const frontendUrl = frontendAddress();
		if (this.usesApi()) {
			// The API cannot carry pictures inside the message, so they are loaded from the website.
			const message = renderEmail(type, data, { frontendUrl, logoSrc: process.env.EMAIL_LOGO_URL || `${frontendUrl}/logo.png` });
			return { ...message, html: message.html.replace(/cid:udaan-([a-z]+)/g, `${frontendUrl}/email/$1.png`) };
		}
		const logoSrc = process.env.EMAIL_LOGO_URL || (RESOLVED_LOGO_PATH ? "cid:udaanLogo" : `${frontendUrl}/logo.png`);
		return renderEmail(type, data, { frontendUrl, logoSrc });
	}

	/** Every picture a message shows, sent with it so it appears without loading anything from the web. */
	attachmentsFor(images = []) {
		return [
			...(!process.env.EMAIL_LOGO_URL && RESOLVED_LOGO_PATH ? [{ filename: "logo.png", path: RESOLVED_LOGO_PATH, cid: "udaanLogo", contentDisposition: "inline" }] : []),
			...images.map(name => ({ filename: `${name}.png`, path: path.join(ART_DIR, `${name}.png`), cid: `udaan-${name}`, contentDisposition: "inline" })),
		];
	}

	async sendEmail({ to, type, data, notificationId, userId }) {
		if (!this.isConfigured && process.env.SMTP_HOST && process.env.SMTP_USER) {
			this.init();
		}
		if (isProduction() && !this.canSend()) {
			return { success: false, error: 'Email delivery is not configured.' };
		}

		const { subject, html, text, images } = this.renderTemplate(type, data);
		const fromAddress =
			process.env.EMAIL_FROM ||
			process.env.SMTP_USER ||
			'"Udaan Scholarship Finder" <notifications@udaan.edu>';

		const attachments = this.attachmentsFor(images);

		let attempt = 1;
		const maxAttempts = 2;
		let lastError = null;

		while (attempt <= maxAttempts) {
			try {
				if (this.canSend()) {
					const info = this.usesApi() ? await this.sendThroughApi({ from: fromAddress, to, subject, html }) : await this.transporter.sendMail({
						from: fromAddress,
						to,
						subject,
						html,
						text,
						attachments,
					});
					this.noteSent();

					try {
						await NotificationLog.create({
							notification: notificationId,
							user: userId,
							channel: "email",
							status: "SUCCESS",
							recipient: to,
							subject,
							attempt,
							messageId: info.messageId,
						});
					} catch (logErr) {}

					return { success: true, messageId: info.messageId };
				} else {
					const mockMessageId = `mock-email-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
					console.log(
						`[EmailService (Simulated)] Dispatched '${subject}' to <${to}> [ID: ${mockMessageId}]`,
					);

					try {
						await NotificationLog.create({
							notification: notificationId,
							user: userId,
							channel: "email",
							status: "SUCCESS",
							recipient: to,
							subject,
							attempt,
							messageId: mockMessageId,
							metadata: { note: "Simulated email in development mode" },
						});
					} catch (logErr) {}

					return { success: true, messageId: mockMessageId };
				}
			} catch (err) {
				lastError = err;
				this.noteFailure(err);
				console.error(
					`[EmailService] Attempt ${attempt} failed sending to ${to}:`,
					err.message,
				);
				if (err.permanent) break;
				attempt++;
				if (attempt <= maxAttempts) {
					await new Promise((resolve) => setTimeout(resolve, 1000));
				}
			}
		}

		await NotificationLog.create({
			notification: notificationId,
			user: userId,
			channel: "email",
			status: "FAILED",
			recipient: to,
			subject,
			attempt: Math.min(attempt, maxAttempts),
			error: lastError?.message || "Unknown error",
		}).catch(() => {});

		return { success: false, error: lastError?.message };
	}
}

export const emailService = new EmailService();
export default emailService;

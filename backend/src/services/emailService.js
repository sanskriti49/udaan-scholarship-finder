import nodemailer from "nodemailer";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import NotificationLog from "../models/NotificationLog.js";
import { renderEmail } from "./emailTemplates.js";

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

class EmailService {
	constructor() {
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
				process.env.NODE_ENV === 'production' ? "[EmailService] Email delivery is unavailable: SMTP is not configured." : "[EmailService] Running in simulated mode (logs to database).",
			);
		}
	}

	async verifyConnection() {
		if (!this.isConfigured && process.env.SMTP_HOST) {
			this.init();
		}
		if (!this.transporter) return false;
		try {
			await this.transporter.verify();
			console.log("[EmailService] SMTP connection verified successfully.");
			return true;
		} catch (err) {
			console.error(
				"[EmailService] SMTP connection verification failed:",
				err.message,
			);
			return false;
		}
	}

	renderTemplate(type, data) {
		// FRONTEND_URL may list several allowed origins. Links go to the first one.
		const frontendUrl = (process.env.FRONTEND_URL || "http://localhost:5173").split(",")[0].trim().replace(/\/+$/, "");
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
		if (process.env.NODE_ENV === 'production' && (!this.isConfigured || !this.transporter)) {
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
				if (this.isConfigured && this.transporter) {
					const info = await this.transporter.sendMail({
						from: fromAddress,
						to,
						subject,
						html,
						text,
						attachments,
					});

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
				console.error(
					`[EmailService] Attempt ${attempt} failed sending to ${to}:`,
					err.message,
				);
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
			attempt: maxAttempts,
			error: lastError?.message || "Unknown error",
		});

		return { success: false, error: lastError?.message };
	}
}

export const emailService = new EmailService();
export default emailService;

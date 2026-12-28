/**
 * Scholarship discovery API. It has no dependency on the language-model runtime, so it stays
 * available when research is disabled or out of quota.
 *
 * With `Accept: application/x-ndjson`, searches stream one JSON object per line: progress
 * events, then a single `result` or `error`. Otherwise the result is one JSON response.
 */
import express from 'express';
import mongoose from 'mongoose';
import { optionalAuth, protect } from '../../middlewares/authMiddleware.js';
import { rateLimiter } from '../../middlewares/rateLimiterMiddleware.js';
import { createDiscoveryCatalogue } from './catalogue.js';
import { DiscoveryError } from './contracts.js';
import { createSearchStore } from './searchStore.js';
import { createDiscoveryService } from './service.js';
import UserProfile from '../../models/UserProfile.js';

const STATUS = { INVALID_SEARCH_INPUT: 400, SEARCH_NOT_FOUND: 404, SEARCH_BUSY: 409, SEARCH_UNAVAILABLE: 503 };
const publicError = error => error instanceof DiscoveryError ? { code: error.code, message: error.message, ...(error.field ? { field: error.field } : {}) } : { code: 'SEARCH_FAILED', message: 'The search could not be completed. Try again in a moment.' };

export function createDiscoveryRouter({ getService, optional = optionalAuth, required = protect, limiter = rateLimiter({ windowMs: 5 * 60 * 1000, max: 40, keyPrefix: 'discovery', message: 'Too many searches. Wait a few minutes and try again.' }) } = {}) {
	let service;
	const current = getService ?? (() => service ??= createDiscoveryService({ catalogue: createDiscoveryCatalogue(), store: createSearchStore({ db: mongoose.connection.db }),
		loadProfile: ownerId => UserProfile.findOne({ user: ownerId }).maxTimeMS(3000).lean() }));
	const router = express.Router();
	router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
	router.use(express.json({ limit: '12kb' }));

	const fail = (res, error) => {
		if (res.destroyed) return;
		if (!(error instanceof DiscoveryError)) console.error('[Discovery]', error?.stack ?? error);
		if (res.headersSent) { res.end(`${JSON.stringify({ type: 'error', error: publicError(error) })}\n`); return; }
		if (error?.retryAfterSeconds) res.set('Retry-After', String(error.retryAfterSeconds));
		res.status(STATUS[error?.code] ?? 500).json({ error: publicError(error) });
	};
	const handle = action => async (req, res) => { try { await action(req, res); } catch (error) { fail(res, error); } };
	const running = action => handle(async (req, res) => {
		const controller = new AbortController(), stream = req.accepts(['application/json', 'application/x-ndjson']) === 'application/x-ndjson';
		res.on('close', () => { if (!res.writableEnded) controller.abort(); });
		let onEvent;
		if (stream) onEvent = event => {
			if (res.destroyed) return;
			if (!res.headersSent) { res.status(200).set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' }); }
			res.write(`${JSON.stringify({ type: 'progress', ...event })}\n`);
		};
		const search = await action(req, { signal: controller.signal, onEvent });
		if (res.destroyed) return;
		if (!stream) return res.json({ search });
		if (!res.headersSent) res.status(200).set('Content-Type', 'application/x-ndjson; charset=utf-8');
		res.end(`${JSON.stringify({ type: 'result', search })}\n`);
	});
	const owner = req => String(req.user._id);

	router.post('/searches', limiter, optional, running((req, options) => current().search({ ownerId: req.user ? owner(req) : null, body: req.body, ...options })));
	router.get('/searches', required, handle(async (req, res) => res.json({ searches: await current().list({ ownerId: owner(req) }) })));
	router.get('/searches/:id', required, handle(async (req, res) => res.json({ search: await current().get({ ownerId: owner(req), id: req.params.id }) })));
	router.post('/searches/:id/continue', limiter, required, running((req, options) => current().continue({ ownerId: owner(req), id: req.params.id, body: req.body, ...options })));
	router.delete('/searches/:id', required, handle(async (req, res) => { await current().remove({ ownerId: owner(req), id: req.params.id }); res.status(204).end(); }));
	router.use((error, req, res, next) => { res.status(error.status === 413 ? 413 : 400).json({ error: { code: 'INVALID_SEARCH_INPUT', message: 'Send the search details as JSON under 12 KB.' } }); });
	return router;
}

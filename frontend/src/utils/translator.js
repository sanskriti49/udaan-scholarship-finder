const LANGUAGE_CODES = ["en", "as", "bn", "bho", "doi", "gu", "gom", "hi", "kn", "mai", "ml", "mni-Mtei", "mr", "ne", "or", "pa", "sa", "sd", "ta", "te", "ur"];

export function getLanguageName(code, locale = "en") {
	if (!code) return "Not detected";
	try { return new Intl.DisplayNames([locale], { type: "language" }).of(code) || code; }
	catch { return code; }
}

export const SUPPORTED_LANGUAGES = LANGUAGE_CODES.map(code => ({
	code, name: getLanguageName(code), native: getLanguageName(code, code),
}));

export function getTranslationLink(text, targetLanguage, sourceLanguage = "auto") {
	return `https://translate.google.com/?${new URLSearchParams({ sl: sourceLanguage, tl: targetLanguage, text, op: "translate" })}`;
}

export function getTranslationErrorMessage(error) {
	if (typeof error?.response?.data?.message === "string") return error.response.data.message;
	if (["ECONNABORTED", "ETIMEDOUT"].includes(error?.code)) return "Translation took too long. Please try again.";
	if (error?.code === "ERR_NETWORK") return "Couldn't reach the translation service. Check your connection and try again.";
	return error?.message || "Translation is unavailable. Please try again.";
}

// The provider drops out for a second or two at a time, so these are worth another try.
// Anything else (an unsupported language, a disabled service) would only fail again.
const PASSING_FAILURES = new Set(["TRANSLATION_UNAVAILABLE", "TRANSLATION_TIMEOUT", "TRANSLATION_BUSY", "INVALID_TRANSLATION", "ERR_NETWORK"]);

const pause = (ms, signal) => new Promise((resolve, reject) => {
	const cancel = () => { clearTimeout(timer); reject(abortError()); };
	const timer = setTimeout(() => { signal?.removeEventListener("abort", cancel); resolve(); }, ms);
	signal?.addEventListener("abort", cancel, { once: true });
});

export function withTranslationRetry(request, { delays = [900, 2500], giveUpAfterMs = 15000, wait = pause, now = Date.now } = {}) {
	return async (payload, signal) => {
		const startedAt = now();
		for (let attempt = 0; ; attempt++) {
			try { return await request(payload, signal); }
			catch (error) {
				const passing = PASSING_FAILURES.has(error?.response?.data?.code ?? error?.code);
				if (signal?.aborted || !passing || attempt >= delays.length || now() - startedAt >= giveUpAfterMs) throw error;
				await wait(delays[attempt], signal);
			}
		}
	};
}

const abortError = () => new DOMException("Translation cancelled", "AbortError");

export function createTitleTranslator(request, { maxEntries = 100, ttlMs = 30 * 60 * 1000, now = Date.now } = {}) {
	const cache = new Map(), pending = new Map();
	return async ({ scholarshipId, title, targetLanguage = "en", sourceLanguage = "auto", signal }) => {
		if (signal?.aborted) throw abortError();
		if (!scholarshipId || typeof title !== "string" || !title.trim()) throw new Error("This scholarship title is unavailable for translation.");
		const key = JSON.stringify([scholarshipId, title, targetLanguage, sourceLanguage]);
		const cached = cache.get(key);
		if (cached && cached.expiresAt > now()) {
			cache.delete(key); cache.set(key, cached); return cached.value;
		}
		cache.delete(key);
		let entry = pending.get(key);
		if (!entry) {
			entry = { controller: new AbortController(), consumers: 0, settled: false };
			entry.promise = Promise.resolve().then(() => {
				if (entry.controller.signal.aborted) throw abortError();
				return request({ scholarshipId, targetLanguage, sourceLanguage }, entry.controller.signal);
			}).then(value => {
				if (entry.controller.signal.aborted) throw abortError();
				if (value?.originalText !== title) throw new Error("The source title has changed. Refresh this scholarship and try again.");
				if (typeof value.translatedText !== "string" || !value.translatedText.trim() || value.targetLanguage?.toLowerCase() !== targetLanguage.toLowerCase()
					|| !["translated", "same-language", "unchanged"].includes(value.status)) throw new Error("The translation could not be read. Please try again.");
				cache.set(key, { value, expiresAt: now() + ttlMs });
				while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
				return value;
			}).finally(() => {
				entry.settled = true;
				if (pending.get(key) === entry) pending.delete(key);
			});
			pending.set(key, entry);
		}
		entry.consumers++;
		return new Promise((resolve, reject) => {
			let finished = false;
			const finish = (callback, value) => {
				if (finished) return;
				finished = true;
				signal?.removeEventListener("abort", cancel);
				entry.consumers--;
				if (!entry.consumers && !entry.settled) {
					entry.controller.abort();
					if (pending.get(key) === entry) pending.delete(key);
				}
				callback(value);
			};
			const cancel = () => finish(reject, abortError());
			signal?.addEventListener("abort", cancel, { once: true });
			entry.promise.then(value => finish(resolve, value), error => finish(reject, error));
			if (signal?.aborted) cancel();
		});
	};
}

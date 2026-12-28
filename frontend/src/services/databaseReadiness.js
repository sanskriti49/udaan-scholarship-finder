import { CanceledError } from 'axios';
import { waitForReadiness } from './navigatorReadiness.js';

const delays = [1000, 2000, 4000, 6000, 6000];
const budgetMs = 20000;
// A search is safe to repeat even when it is sent as a POST. Such a call says so with `readOnly`.
const isRead = config => (config.method || 'get').toLowerCase() === 'get' || config.readOnly === true;
// A page that shows its own waiting state sets `patienceMs`: it is retried more often, for longer, and also while the server cannot be reached.
const PATIENT_DELAY = 1500;
const budgetOf = config => config.patienceMs > 0 ? config.patienceMs : budgetMs;
const offline = () => globalThis.navigator?.onLine === false;

export function installDatabaseReadRecovery(api, { wait = waitForReadiness, now = Date.now, getSession = () => null } = {}) {
  let session = getSession(), sessionVersion = 0;
  const version = () => {
    const current = getSession();
    if (current !== session) { session = current; sessionVersion++; }
    return sessionVersion;
  };
  const cancelIfChanged = config => {
    if (config.signal?.aborted || config.cancelToken?.reason || config.__udaanStartupRead.session !== version()) {
      throw new CanceledError('The startup read was cancelled.', config);
    }
  };
  const request = api.interceptors.request.use(config => {
    if (isRead(config)) {
      config.__udaanStartupRead ??= { retries: 0, startedAt: now(), session: version() };
      cancelIfChanged(config);
    }
    return config;
  });
  const response = api.interceptors.response.use(value => value, async error => {
    const config = error.config, result = error.response;
    if (!config || !isRead(config)) throw error;
    const patient = config.patienceMs > 0, starting = result?.status === 503 && result.data?.error?.code === 'DATABASE_INITIALIZING';
    const unreachable = patient && !result && error.code === 'ERR_NETWORK' && !offline();
    if (!starting && !unreachable) throw error;
    const state = config.__udaanStartupRead;
    if (!state || (!patient && state.retries >= delays.length)) throw error;
    cancelIfChanged(config);
    let delay = patient ? PATIENT_DELAY : delays[state.retries];
    const header = result?.headers?.get?.('retry-after') ?? result?.headers?.['retry-after'];
    if (header !== undefined && header !== null && String(header).trim() !== '') {
      const seconds = Number(header);
      const after = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - now();
      if (Number.isFinite(after)) delay = Math.max(delay, after);
    }
    if (now() + delay >= state.startedAt + budgetOf(config)) throw error;
    config.onWaiting?.();
    try { await wait(delay, config.signal); }
    catch (waitError) { cancelIfChanged(config); throw waitError; }
    cancelIfChanged(config);
    const remaining = state.startedAt + budgetOf(config) - now();
    if (remaining <= 0) throw error;
    state.retries++;
    config.timeout = Math.min(config.timeout > 0 ? config.timeout : remaining, remaining);
    return api.request(config);
  });
  return () => { api.interceptors.request.eject(request); api.interceptors.response.eject(response); };
}

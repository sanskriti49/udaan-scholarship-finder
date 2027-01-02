import axios from "axios";
import { installDatabaseReadRecovery } from './databaseReadiness.js';
import { installAuthSession } from './authSession.js';

function resolveApiBaseUrl() {
  const envUrl = import.meta.env.VITE_API_URL;
  if (!envUrl) {
    return "http://localhost:5000/api";
  }

  const cleanUrl = envUrl.trim().replace(/\/+$/, "");
  if (cleanUrl.endsWith("/api")) {
    return cleanUrl;
  }
  return `${cleanUrl}/api`;
}

const api = axios.create({
  baseURL: resolveApiBaseUrl(),
  withCredentials: true,
});

installDatabaseReadRecovery(api, { getSession: () => localStorage.getItem('token') });
installAuthSession(api);

/** A quiet hello from any page. A sleeping server starts waking now, not when the student opens the list. */
export const wakeServer = () => { fetch(`${resolveApiBaseUrl()}/health`, { priority: "low" }).catch(() => {}); };

export default api;

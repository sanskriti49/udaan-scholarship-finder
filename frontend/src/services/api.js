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

export default api;

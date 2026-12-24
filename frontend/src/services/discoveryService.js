import api from "./api";
import { createDiscoveryClient } from "./discoveryClient.js";

export const discoveryService = createDiscoveryClient({ api, baseUrl: () => api.defaults.baseURL, token: () => localStorage.getItem("token") });

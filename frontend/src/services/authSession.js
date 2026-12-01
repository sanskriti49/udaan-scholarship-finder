/** A failed request may expire only the session that authorized that request. */
export function installAuthSession(api, { storage = localStorage, changed = () => window.dispatchEvent(new Event('auth-changed')) } = {}) {
  const request = api.interceptors.request.use(config => {
    const token = storage.getItem('token');
    config.__udaanAuthToken = token;
    if (token) config.headers.Authorization = `Bearer ${token}`;
    else delete config.headers.Authorization;
    return config;
  });
  const response = api.interceptors.response.use(value => value, error => {
    const token = error.config?.__udaanAuthToken;
    if (error.response?.status === 401 && token && storage.getItem('token') === token) {
      storage.removeItem('token');
      storage.removeItem('user');
      changed();
    }
    return Promise.reject(error);
  });
  return () => { api.interceptors.request.eject(request); api.interceptors.response.eject(response); };
}

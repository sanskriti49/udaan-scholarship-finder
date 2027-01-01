import api from "./api";

const send = async (method, path, body) => (await api.request({ method, url: `/auth${path}`, data: body })).data;

export const loginUser = (credentials) => send("post", "/login", credentials);
export const signupUser = (formData) => send("post", "/register", formData);
export const googleAuth = (credential) => send("post", "/google", { credential });

export const requestPasswordReset = (email) => send("post", "/forgot-password", { email });
export const resetPassword = (token, password) => send("post", "/reset-password", { token, password });
export const changePassword = (currentPassword, newPassword) => send("post", "/password", { currentPassword, newPassword });

export const linkGoogle = (credential, password) => send("post", "/google/link", { credential, password });
/** Takes the password, or the email address from students who sign in with Google. */
export const deleteAccount = (proof) => send("delete", "/me", proof);

export const confirmEmail = (token) => send("post", "/confirm-email", { token });
export const resendConfirmation = () => send("post", "/confirm-email/resend");

export const getAccount = () => send("get", "/me");
export const getSessions = () => send("get", "/sessions");
export const endSession = (id) => send("delete", `/sessions/${encodeURIComponent(id)}`);
export const endOtherSessions = () => send("delete", "/sessions");

/** Ends this sign-in on the server. Not waited for, so signing out is instant even when the server is asleep. */
export const endThisSession = (token) => {
  if (!token) return;
  fetch(`${api.defaults.baseURL}/auth/logout`, { method: "POST", keepalive: true, headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
};

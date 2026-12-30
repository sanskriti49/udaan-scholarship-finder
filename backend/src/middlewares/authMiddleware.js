import jwt from "jsonwebtoken";
import User from "../models/User.js";
import { sessionIsOpen } from "../services/sessionService.js";

const credentialError = err => ['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(err.name);
const unavailable = res => res.status(503).json({ message: "Sign-in could not be checked right now. Please try again.",
  error: { code: "AUTH_UNAVAILABLE", message: "Sign-in could not be checked right now. Please try again." } });

function identity(token) {
  if (!process.env.JWT_SECRET) throw new Error('Authentication is not configured');
  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  if (typeof decoded?.id !== 'string' || !/^[a-f\d]{24}$/i.test(decoded.id)) throw new jwt.JsonWebTokenError('Invalid identity');
  return { id: decoded.id, sid: typeof decoded.sid === 'string' ? decoded.sid : null, iat: decoded.iat };
}

/** The account behind a token. `ended` means the token was fine once, but that sign-in has since been closed. */
async function account(token) {
  const user = await User.findById(token.id).select("-password");
  return user && !await sessionIsOpen(token, user) ? { ended: true } : { user };
}

export const protect = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ message: "Not authorized, no token" });
    }

    const token = authHeader.split(" ")[1];
    let claims;
    try { claims = identity(token); }
    catch (err) {
      if (credentialError(err)) return res.status(401).json({ message: "Not authorized, invalid token" });
      return unavailable(res);
    }
    const { user, ended } = await account(claims);
    if (ended) return res.status(401).json({ message: "You’ve been signed out. Please sign in again.", error: { code: "SESSION_ENDED" } });
    req.user = user;
    req.sessionId = claims.sid;

    if (!req.user) {
      return res.status(401).json({ message: "User not found" });
    }

    next();
  } catch (err) {
    return unavailable(res);
  }
};

export const authorizeRoles = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: "Access denied" });
    }
    next();
  };
};

export const optionalAuth = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) return next();
  let claims;
  try { claims = identity(authHeader.split(" ")[1]); }
  catch (err) { return credentialError(err) ? next() : unavailable(res); }
  try { const { user } = await account(claims); if (user) { req.user = user; req.sessionId = claims.sid; } }
  catch { return unavailable(res); }
  next();
};

import jwt from "jsonwebtoken";
import User from "../models/User.js";

const credentialError = err => ['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(err.name);
const unavailable = res => res.status(503).json({ message: "Sign-in could not be checked right now. Please try again.",
  error: { code: "AUTH_UNAVAILABLE", message: "Sign-in could not be checked right now. Please try again." } });

function identity(token) {
  if (!process.env.JWT_SECRET) throw new Error('Authentication is not configured');
  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  if (typeof decoded?.id !== 'string' || !/^[a-f\d]{24}$/i.test(decoded.id)) throw new jwt.JsonWebTokenError('Invalid identity');
  return decoded.id;
}

export const protect = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ message: "Not authorized, no token" });
    }

    const token = authHeader.split(" ")[1];
    let id;
    try { id = identity(token); }
    catch (err) {
      if (credentialError(err)) return res.status(401).json({ message: "Not authorized, invalid token" });
      return unavailable(res);
    }
    req.user = await User.findById(id).select("-password");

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

/**
 * Optional authentication: if Bearer token is passed, resolves user, but does not block guests
 */
export const optionalAuth = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) return next();
  let id;
  try { id = identity(authHeader.split(" ")[1]); }
  catch (err) { return credentialError(err) ? next() : unavailable(res); }
  // A storage failure must not silently turn an authenticated write into a guest workflow.
  try { req.user = await User.findById(id).select("-password"); }
  catch { return unavailable(res); }
  next();
};

import express from "express";
import {
	registerUser,
	loginUser,
	googleLogin,
	linkGoogleAccount,
} from "../controllers/authController.js";

import {
	changePassword, closeAccount, confirmEmailAddress, endOtherSessions, endSession, forgotPassword, getAccount, listSessions, logout, resendConfirmation, resetPassword,
} from "../controllers/accountController.js";
import { verifyTurnstile } from "../middlewares/turnstileMiddleware.js";
import { accountLimiter, accountEmailLimiter, authLimiter } from "../middlewares/rateLimiterMiddleware.js";
import { protect } from "../middlewares/authMiddleware.js";

const router = express.Router();

// Signed-in students are counted by account, so these come before the allowance shared by a whole network.
router.post("/confirm-email/resend", protect, accountEmailLimiter, resendConfirmation);
router.get("/me", protect, getAccount);
router.post("/password", protect, accountLimiter, changePassword);
router.delete("/me", protect, accountLimiter, closeAccount);
router.post("/logout", protect, logout);
router.get("/sessions", protect, listSessions);
router.delete("/sessions", protect, endOtherSessions);
router.delete("/sessions/:id", protect, endSession);

router.use(authLimiter);

router.post("/register", verifyTurnstile, registerUser);
router.post("/login", accountLimiter, verifyTurnstile, loginUser);
router.post("/google", googleLogin);
router.post("/google/link", protect, accountLimiter, linkGoogleAccount);
router.post("/forgot-password", accountEmailLimiter, forgotPassword);
router.post("/reset-password", resetPassword);
router.post("/confirm-email", confirmEmailAddress);

export default router;

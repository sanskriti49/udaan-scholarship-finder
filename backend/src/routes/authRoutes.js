import express from "express";
import {
	registerUser,
	loginUser,
	googleLogin,
	linkGoogleAccount,
} from "../controllers/authController.js";

import { verifyTurnstile } from "../middlewares/turnstileMiddleware.js";
import { accountLimiter, authLimiter } from "../middlewares/rateLimiterMiddleware.js";
import { protect } from "../middlewares/authMiddleware.js";

const router = express.Router();

router.use(authLimiter);

router.post("/register", verifyTurnstile, registerUser);
router.post("/login", accountLimiter, verifyTurnstile, loginUser);
router.post("/google", googleLogin);
router.post("/google/link", protect, linkGoogleAccount);

export default router;

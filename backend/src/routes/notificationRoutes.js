import express from "express";
import {
	getNotifications,
	getUnreadCount,
	markAsRead,
	markAllAsRead,
	deleteNotification,
	getPreferences,
	updatePreferences,
	sendTestNotification,
	triggerSchedulerJob,
} from "../controllers/notificationController.js";
import { testAlertLimiter } from "../middlewares/rateLimiterMiddleware.js";
import { protect, authorizeRoles } from "../middlewares/authMiddleware.js";

const router = express.Router();

router.use(protect);

router.get("/", getNotifications);
router.get("/unread-count", getUnreadCount);
router.get("/preferences", getPreferences);
router.put("/preferences", updatePreferences);
router.patch("/:id/read", markAsRead);
router.post("/mark-all-read", markAllAsRead);
router.delete("/:id", deleteNotification);
router.post("/test", testAlertLimiter, sendTestNotification);
router.post("/trigger-job", authorizeRoles("admin"), triggerSchedulerJob);

export default router;

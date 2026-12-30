import express from "express";
import { authorizeRoles, protect } from "../middlewares/authMiddleware.js";
import { getSystemStatus } from "../controllers/systemStatusController.js";

const router = express.Router();
router.get("/status", protect, authorizeRoles("admin"), getSystemStatus);

export default router;

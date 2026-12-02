import express from "express";
import authMiddleware from "../middleware/auth.middleware.js";
import { uploadBusinessImage } from "../controllers/upload.controller.js";

const router = express.Router();

router.post(
    "/:businessId",
    authMiddleware,
    express.raw({ type: "*/*", limit: "8mb" }),
    uploadBusinessImage
);

export default router;

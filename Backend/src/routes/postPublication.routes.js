import express from "express";
import { createPublication, getPublicationHistory } from "../controllers/postPublication.controller.js";
import authMiddleware from "../middleware/auth.middleware.js";




const router = express.Router();


router.get(
    "/",
    authMiddleware,
    getPublicationHistory
);

router.post(
    "/",
    authMiddleware,
    createPublication
);




export default router;
import express from "express";
import authMiddleware from "../middleware/auth.middleware.js";
import {
    getBusinessAnalytics,
    syncInstagramAnalyticsForBusiness,
    syncFacebookAnalyticsForBusiness,
    syncGoogleBusinessAnalyticsForBusiness,
    getBusinessAnalyticsSummary,
} from "../controllers/analytics.controller.js";

const router = express.Router();

router.get(
    "/business/:businessId",
    authMiddleware,
    getBusinessAnalytics
);

router.post(
    "/business/:businessId/instagram/sync",
    authMiddleware,
    syncInstagramAnalyticsForBusiness
);

router.post(
    "/business/:businessId/facebook/sync",
    authMiddleware,
    syncFacebookAnalyticsForBusiness
);

router.post(
    "/business/:businessId/google-business/sync",
    authMiddleware,
    syncGoogleBusinessAnalyticsForBusiness
);

router.get(
    "/business/:businessId/summary",
    authMiddleware,
    getBusinessAnalyticsSummary
);

export default router;
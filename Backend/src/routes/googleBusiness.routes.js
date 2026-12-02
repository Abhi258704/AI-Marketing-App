import express from "express";
import { publishGoogleBusinessPublication } from "../controllers/publish.controller.js";
import authMiddleware from "../middleware/auth.middleware.js";
import {
  disconnectGoogleBusiness,
  getGoogleBusinessConnection,
  listGoogleBusinessAccounts,
  listGoogleBusinessLocations,
  listGoogleBusinessReviews,
  getGoogleBusinessReviewLink,
  googleBusinessOAuthCallback,
  startGoogleBusinessConnection,
  getGoogleBusinessLocationMapping,
  saveGoogleBusinessLocationMapping,
  deleteGoogleBusinessLocationMapping,
} from "../controllers/googleBusiness.controller.js";
import {
  generateGoogleBusinessReviewReplyDraft,
  listGoogleBusinessReviewReplyDrafts,
  saveGoogleBusinessReviewReplyDraft,
  publishGoogleBusinessReviewReplyDraft,
  reconcileGoogleBusinessReviewReplyDraft,
} from "../controllers/googleReviewReply.controller.js";

const router = express.Router();

// Google redirects here without the app's Bearer token.
// The callback is protected by a single-use, time-limited OAuth state.
router.get("/callback", googleBusinessOAuthCallback);

router.use(authMiddleware);
router.post("/publish/:publicationId", publishGoogleBusinessPublication);
router.post("/connect", startGoogleBusinessConnection);
router.get("/connection", getGoogleBusinessConnection);
router.get("/accounts", listGoogleBusinessAccounts);
router.get("/accounts/:accountId/locations", listGoogleBusinessLocations);
router.get("/businesses/:businessId/reviews", listGoogleBusinessReviews);
router.get("/businesses/:businessId/review-link", getGoogleBusinessReviewLink);
router.get(
  "/businesses/:businessId/review-reply-drafts",
  listGoogleBusinessReviewReplyDrafts
);
router.post(
  "/businesses/:businessId/reviews/:reviewId/draft-reply",
  generateGoogleBusinessReviewReplyDraft
);
router.put(
  "/businesses/:businessId/reviews/:reviewId/draft-reply",
  saveGoogleBusinessReviewReplyDraft
);
router.post(
  "/businesses/:businessId/reviews/:reviewId/publish-reply",
  publishGoogleBusinessReviewReplyDraft
);
router.post(
  "/businesses/:businessId/reviews/:reviewId/reconcile-reply",
  reconcileGoogleBusinessReviewReplyDraft
);
router.get("/businesses/:businessId/location", getGoogleBusinessLocationMapping);
router.put("/businesses/:businessId/location", saveGoogleBusinessLocationMapping);
router.delete("/businesses/:businessId/location", deleteGoogleBusinessLocationMapping);
router.delete("/connection", disconnectGoogleBusiness);

export default router;

import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { TEMP_MEDIA_ROOT } from "./services/media-storage.service.js";

import authRoutes from "./routes/auth.routes.js";
import userRoutes from "./routes/user.routes.js";
import businessRoutes from "./routes/business.routes.js";
import socialAccountRoutes from "./routes/socialAccount.routes.js";
import errorHandler from "./middleware/error.middleware.js";
import aiRoutes from "./routes/ai.routes.js";
import postRoutes from "./routes/post.routes.js";
import postPublicationRoutes from "./routes/postPublication.routes.js";
import instagramRoutes from "./routes/instagram.routes.js";
import facebookRoutes from "./routes/facebook.routes.js";
import publishRoutes from "./routes/publish.routes.js";
import recommendationRoutes from "./routes/recommendation.routes.js";
import notificationRoutes from "./routes/notification.routes.js";
import analyticsRoutes from "./routes/analytics.routes.js";
import uploadRoutes from "./routes/upload.routes.js";
import seoRoutes from "./routes/seo.routes.js";
import googleBusinessRoutes from "./routes/googleBusiness.routes.js";

dotenv.config();

const app = express();

// Only allow browser requests from explicitly configured frontend origins.
// CORS_ORIGINS accepts a comma-separated list; FRONTEND_URL remains supported
// as the primary deployed frontend origin for existing OAuth configuration.
const normalizeOrigin = (value) => value.trim().replace(/\\/+$/, "");
const allowedOrigins = new Set(
  [
    process.env.FRONTEND_URL || "",
    ...(process.env.CORS_ORIGINS || "").split(","),
    ...(process.env.NODE_ENV === "production"
      ? []
      : ["http://localhost:3000", "http://localhost:3001", "http://127.0.0.1:3000"]),
  ]
    .map(normalizeOrigin)
    .filter(Boolean)
);

app.use(
  cors({
    origin(origin, callback) {
      // Requests without an Origin header (for example, server-to-server calls
      // and health checks) are not subject to browser CORS restrictions.
      if (!origin || allowedOrigins.has(origin)) {
        return callback(null, true);
      }

      const error = new Error("Origin is not allowed by CORS");
      error.status = 403;
      return callback(error);
    },
  })
);
app.use(express.json({ limit: "12mb" }));

// Temporary previews are served from Backend/public/temp. Files are promoted to Cloudinary
// when their draft is scheduled or published.
app.use("/temp", express.static(TEMP_MEDIA_ROOT, {
  etag: false,
  maxAge: 0,
  setHeaders(response) {
    response.setHeader("Cache-Control", "no-store");
  },
}));

app.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    service: "ai-marketing-api",
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
  });
});

app.get("/", (_req, res) => res.json({ message: "AI Marketing Platform API is running" }));

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/businesses", businessRoutes);
app.use("/api/social-accounts", socialAccountRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/posts", postRoutes);
app.use("/api/post-publications", postPublicationRoutes);
app.use("/api/instagram", instagramRoutes);
app.use("/api/facebook", facebookRoutes);
app.use("/api/publish", publishRoutes);
app.use("/api/recommendations", recommendationRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/uploads", uploadRoutes);
app.use("/api/seo", seoRoutes);
app.use("/api/google-business", googleBusinessRoutes);

app.use(errorHandler);
export default app;

import { createHash, randomBytes } from "node:crypto";
import GoogleBusinessConnection from "../models/googleBusinessConnection.model.js";
import GoogleBusinessLocation from "../models/googleBusinessLocation.model.js";
import Business from "../models/business.model.js";
import SocialAccount from "../models/socialAccount.model.js";
import mongoose from "mongoose";
import GoogleBusinessOAuthState from "../models/googleBusinessOAuthState.model.js";
import {
  fetchGoogleBusinessAccounts,
  fetchGoogleBusinessLocations,
  fetchGoogleBusinessReviews,
  getGoogleBusinessAccessToken,
} from "../services/google-business.service.js";
import {
  createGoogleBusinessAuthorizationUrl,
  exchangeGoogleBusinessCode,
  getGoogleBusinessProfile,
} from "../services/google-business.service.js";
import {
  decryptGoogleBusinessToken,
  encryptGoogleBusinessToken,
  validateGoogleBusinessEncryptionConfig,
} from "../services/google-business-crypto.service.js";

function getFrontendUrl() {
  const value = process.env.FRONTEND_URL || "http://localhost:3000";
  let url;

  try {
    url = new URL(value);
  } catch {
    throw new Error("FRONTEND_URL must be a valid frontend origin.");
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("FRONTEND_URL must use HTTP or HTTPS.");
  }

  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new Error("FRONTEND_URL must use HTTPS in production.");
  }

  return url;
}

function redirectToFrontend(res, status, message = "") {
  const destination = new URL("/", getFrontendUrl());
  destination.searchParams.set("gbp", status);

  if (message) {
    destination.searchParams.set("gbp_message", message.slice(0, 180));
  }

  return res.redirect(302, destination.toString());
}

function safeGoogleError(error) {
  const status = error?.response?.status;
  if (status === 401) return "Google authorization expired. Connect the account again.";
  if (status === 403) return "Google did not allow access. Check the Google account permissions and API access.";
  if (error?.message?.includes("GBP_TOKEN_ENCRYPTION_KEY")) {
    return "The backend Google Business token-encryption key is not configured.";
  }
  return "Google Business Profile could not complete the connection. Check the configuration and try again.";
}

export async function startGoogleBusinessConnection(req, res) {
  try {
    validateGoogleBusinessEncryptionConfig();
    getFrontendUrl();

    const state = randomBytes(32).toString("hex");
    const stateHash = createHash("sha256").update(state).digest("hex");

    await GoogleBusinessOAuthState.create({
      stateHash,
      userId: req.user._id,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    });

    const authorizationUrl = createGoogleBusinessAuthorizationUrl(state);
    return res.status(200).json({ authorizationUrl });
  } catch (error) {
    console.error("Start Google Business OAuth error:", error.message);
    return res.status(503).json({
      message: error.message || "Google Business Profile connection is not configured.",
    });
  }
}

export async function googleBusinessOAuthCallback(req, res) {
  try {
    const state = String(req.query.state || "");

    if (!/^[a-f0-9]{64}$/i.test(state)) {
      return redirectToFrontend(res, "error", "The Google connection state is invalid or expired. Start again.");
    }

    const stateHash = createHash("sha256").update(state).digest("hex");
    const stateRecord = await GoogleBusinessOAuthState.findOneAndDelete({
      stateHash,
      expiresAt: { $gt: new Date() },
    });

    if (!stateRecord) {
      return redirectToFrontend(res, "error", "The Google connection request expired. Start again.");
    }

    if (req.query.error) {
      return redirectToFrontend(res, "error", "Google access was cancelled or denied.");
    }

    const code = String(req.query.code || "");
    if (!code) {
      return redirectToFrontend(res, "error", "Google did not return an authorization code.");
    }

    const tokens = await exchangeGoogleBusinessCode(code);
    const existing = await GoogleBusinessConnection.findOne({
      userId: stateRecord.userId,
    }).select("+refreshTokenEncrypted");

    let profile = {};
    if (tokens.access_token) {
      try {
        profile = await getGoogleBusinessProfile(tokens.access_token);
      } catch (error) {
        console.warn("Google Business profile lookup failed:", error.message);
      }
    }

    const previousEmail = existing?.googleEmail?.toLowerCase() || null;
    const nextEmail = profile.email?.toLowerCase() || previousEmail;
    const accountChanged = Boolean(
      previousEmail && nextEmail && previousEmail !== nextEmail
    );

    let refreshToken = tokens.refresh_token || null;

    if (!refreshToken && existing?.refreshTokenEncrypted && !accountChanged) {
      refreshToken = decryptGoogleBusinessToken(existing.refreshTokenEncrypted);
    }

    if (!refreshToken) {
      return redirectToFrontend(
        res,
        "error",
        "Google did not provide an offline refresh token. Retry and approve access for the selected Google account."
      );
    }

    await GoogleBusinessConnection.findOneAndUpdate(
      { userId: stateRecord.userId },
      {
        $set: {
          googleEmail: nextEmail,
          googleName: profile.name || existing?.googleName || null,
          refreshTokenEncrypted: encryptGoogleBusinessToken(refreshToken),
          scopes: tokens.scope ? tokens.scope.split(" ") : [],
          status: "connected",
          connectedAt: new Date(),
          lastError: null,
        },
      },
      { returnDocument: "after", upsert: true, runValidators: true }
    );

    return redirectToFrontend(res, "connected");
  } catch (error) {
    console.error(
      "Google Business OAuth callback error:",
      error.response?.data || error.message
    );

    try {
      return redirectToFrontend(res, "error", safeGoogleError(error));
    } catch (redirectError) {
      console.error("Google Business callback redirect error:", redirectError.message);
      return res.status(500).send("Google Business Profile connection failed. Return to the app and try again.");
    }
  }
}


async function getConnectedGoogleBusinessAccount(userId) {
  return GoogleBusinessConnection.findOne({
    userId,
    status: "connected",
  }).select("+refreshTokenEncrypted");
}

export async function listGoogleBusinessAccounts(req, res) {
  try {
    const connection = await getConnectedGoogleBusinessAccount(req.user._id);
    if (!connection) {
      return res.status(409).json({ message: "Connect Google Business Profile first." });
    }

    const accessToken = await getGoogleBusinessAccessToken(
      connection,
      decryptGoogleBusinessToken
    );
    const accounts = await fetchGoogleBusinessAccounts(accessToken);

    return res.status(200).json({
      accounts: accounts.map((account) => ({
        name: account.name,
        accountName: account.accountName || null,
        type: account.type || null,
        role: account.role || null,
        permissionLevel: account.permissionLevel || null,
      })),
    });
  } catch (error) {
    console.error("List Google Business accounts error:", error.response?.data || error.message);
    if (error.response?.status === 401) {
      await GoogleBusinessConnection.updateOne(
        { userId: req.user._id },
        { $set: { status: "reauthorization_required", lastError: "Google authorization needs to be renewed." } }
      );
    }
    return res.status(error.response?.status === 403 ? 403 : 502).json({
      message: error.response?.data?.error?.message || safeGoogleError(error),
    });
  }
}

export async function listGoogleBusinessLocations(req, res) {
  try {
    const connection = await getConnectedGoogleBusinessAccount(req.user._id);
    if (!connection) {
      return res.status(409).json({ message: "Connect Google Business Profile first." });
    }

    const accountId = String(req.params.accountId || "");
    if (!/^[A-Za-z0-9_-]+$/.test(accountId)) {
      return res.status(400).json({ message: "Invalid Google Business account ID." });
    }

    const accessToken = await getGoogleBusinessAccessToken(
      connection,
      decryptGoogleBusinessToken
    );
    const locations = await fetchGoogleBusinessLocations(
      accessToken,
      `accounts/${accountId}`
    );

    return res.status(200).json({
      locations: locations.map((location) => ({
        name: location.name,
        title: location.title || null,
        storeCode: location.storeCode || null,
        websiteUri: location.websiteUri || null,
        phoneNumbers: location.phoneNumbers || null,
        storefrontAddress: location.storefrontAddress || null,
        primaryCategory: location.primaryCategory || null,
        metadata: location.metadata || null,
      })),
    });
  } catch (error) {
    console.error("List Google Business locations error:", error.response?.data || error.message);
    if (error.response?.status === 401) {
      await GoogleBusinessConnection.updateOne(
        { userId: req.user._id },
        { $set: { status: "reauthorization_required", lastError: "Google authorization needs to be renewed." } }
      );
    }
    return res.status(error.response?.status === 403 ? 403 : 502).json({
      message: error.response?.data?.error?.message || safeGoogleError(error),
    });
  }
}


async function getOwnedBusiness(businessId, userId) {
  if (!mongoose.isValidObjectId(businessId)) return null;
  return Business.findOne({ _id: businessId, ownerId: userId, isActive: true });
}

export async function getGoogleBusinessLocationMapping(req, res) {
  try {
    const business = await getOwnedBusiness(req.params.businessId, req.user._id);
    if (!business) return res.status(404).json({ message: "Business not found." });

    const mapping = await GoogleBusinessLocation.findOne({
      businessId: business._id,
      userId: req.user._id,
    });

    return res.status(200).json({ mapping });
  } catch (error) {
    console.error("Get Google Business location mapping error:", error.message);
    return res.status(500).json({ message: "Could not load the Google Business location mapping." });
  }
}

export async function saveGoogleBusinessLocationMapping(req, res) {
  try {
    const { accountName, locationName } = req.body || {};
    const business = await getOwnedBusiness(req.params.businessId, req.user._id);
    if (!business) return res.status(404).json({ message: "Business not found." });

    if (
      typeof accountName !== "string" ||
      !/^accounts\/[A-Za-z0-9_-]+$/.test(accountName) ||
      typeof locationName !== "string" ||
      !/^locations\/[A-Za-z0-9_-]+$/.test(locationName)
    ) {
      return res.status(400).json({ message: "A valid Google account and location are required." });
    }

    const connection = await getConnectedGoogleBusinessAccount(req.user._id);
    if (!connection) {
      return res.status(409).json({ message: "Connect Google Business Profile first." });
    }

    const accessToken = await getGoogleBusinessAccessToken(connection, decryptGoogleBusinessToken);
    const accounts = await fetchGoogleBusinessAccounts(accessToken);
    if (!accounts.some((account) => account.name === accountName)) {
      return res.status(403).json({ message: "This Google Business account is not accessible." });
    }

    const locations = await fetchGoogleBusinessLocations(accessToken, accountName);
    const selectedLocation = locations.find((location) => location.name === locationName);
    if (!selectedLocation) {
      return res.status(403).json({ message: "This Google Business location is not accessible through the connected account." });
    }

    if (!selectedLocation.title) {
      return res.status(422).json({ message: "Google did not return a name for this location." });
    }

    const existingMapping = await GoogleBusinessLocation.findOne({ businessId: business._id });
    const conflictingMapping = await GoogleBusinessLocation.findOne({
      googleLocationName: locationName,
      businessId: { $ne: business._id },
    });
    if (conflictingMapping) {
      return res.status(409).json({ message: "This Google Business location is already linked to another app business." });
    }

    const mapping = await GoogleBusinessLocation.findOneAndUpdate(
      { businessId: business._id, userId: req.user._id },
      {
        $set: {
          googleAccountName: accountName,
          googleLocationName: locationName,
          locationTitle: selectedLocation.title,
          storeCode: selectedLocation.storeCode || null,
          websiteUri: selectedLocation.websiteUri || null,
          phoneNumbers: selectedLocation.phoneNumbers || null,
          storefrontAddress: selectedLocation.storefrontAddress || null,
          categories: selectedLocation.categories || null,
          mappedAt: new Date(),
        },
      },
      { returnDocument: "after", upsert: true, runValidators: true }
    );

    // Keep the shared publishing destination model in sync with the selected GBP
    // location. Google credentials remain user-level and are never copied here.
    await SocialAccount.updateMany(
      { businessId: business._id, platform: "google_business" },
      { $set: { status: "disconnected" } }
    );
    await SocialAccount.findOneAndUpdate(
      { businessId: business._id, platform: "google_business", platformAccountId: locationName },
      {
        $set: {
          accountName: selectedLocation.title,
          status: "connected",
          connectedAt: new Date(),
          accessToken: null,
          refreshToken: null,
          accessTokenEncrypted: null,
          refreshTokenEncrypted: null,
          tokenExpiresAt: null,
        },
      },
      { upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true }
    );

    return res.status(200).json({
      message: existingMapping ? "Google Business location updated." : "Google Business location linked successfully.",
      mapping,
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ message: "This Google Business location or app business is already linked." });
    }
    console.error("Save Google Business location mapping error:", error.response?.data || error.message);
    if (error.response?.status === 401) {
      await GoogleBusinessConnection.updateOne(
        { userId: req.user._id },
        { $set: { status: "reauthorization_required", lastError: "Google authorization needs to be renewed." } }
      );
    }
    return res.status(error.response?.status === 403 ? 403 : 502).json({
      message: error.response?.data?.error?.message || safeGoogleError(error),
    });
  }
}

export async function deleteGoogleBusinessLocationMapping(req, res) {
  try {
    const business = await getOwnedBusiness(req.params.businessId, req.user._id);
    if (!business) return res.status(404).json({ message: "Business not found." });

    const result = await GoogleBusinessLocation.deleteOne({
      businessId: business._id,
      userId: req.user._id,
    });
    await SocialAccount.updateMany(
      { businessId: business._id, platform: "google_business" },
      { $set: { status: "disconnected" } }
    );

    if (!result.deletedCount) {
      return res.status(404).json({ message: "No Google Business location is linked to this business." });
    }

    return res.status(200).json({ message: "Google Business location unlinked successfully." });
  } catch (error) {
    console.error("Delete Google Business location mapping error:", error.message);
    return res.status(500).json({ message: "Could not unlink the Google Business location." });
  }
}


export async function getGoogleBusinessReviewLink(req, res) {
  try {
    const business = await getOwnedBusiness(req.params.businessId, req.user._id);
    if (!business) return res.status(404).json({ message: "Business not found." });

    const mapping = await GoogleBusinessLocation.findOne({
      businessId: business._id,
      userId: req.user._id,
    });
    if (!mapping) {
      return res.status(409).json({ message: "Link a Google Business location to this business first." });
    }

    const connection = await getConnectedGoogleBusinessAccount(req.user._id);
    if (!connection) {
      return res.status(409).json({ message: "Connect Google Business Profile first." });
    }

    const accessToken = await getGoogleBusinessAccessToken(connection, decryptGoogleBusinessToken);
    const locations = await fetchGoogleBusinessLocations(accessToken, mapping.googleAccountName);
    const location = locations.find((item) => item.name === mapping.googleLocationName);
    if (!location) {
      return res.status(404).json({ message: "The linked Google Business location is no longer accessible. Re-link the location in Settings." });
    }

    const reviewUrl = location.metadata?.newReviewUri;
    if (typeof reviewUrl !== "string") {
      return res.status(409).json({ message: "Google has not provided a review link for this location. Confirm the listing is verified and try again." });
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(reviewUrl);
    } catch {
      return res.status(502).json({ message: "Google returned an invalid review link." });
    }
    if (parsedUrl.protocol !== "https:" || !["search.google.com", "g.page"].includes(parsedUrl.hostname)) {
      return res.status(502).json({ message: "Google returned an unsupported review link." });
    }

    return res.status(200).json({
      reviewUrl: parsedUrl.toString(),
      locationTitle: location.title || mapping.locationTitle,
    });
  } catch (error) {
    console.error("Get Google Business review link error:", error.response?.data || error.message);
    if (error.response?.status === 401) {
      await GoogleBusinessConnection.updateOne(
        { userId: req.user._id },
        { $set: { status: "reauthorization_required", lastError: "Google authorization needs to be renewed." } }
      );
    }
    return res.status(error.response?.status === 403 ? 403 : 502).json({
      message: error.response?.data?.error?.message || safeGoogleError(error),
    });
  }
}

export async function listGoogleBusinessReviews(req, res) {
  try {
    const business = await getOwnedBusiness(req.params.businessId, req.user._id);
    if (!business) return res.status(404).json({ message: "Business not found." });

    const mapping = await GoogleBusinessLocation.findOne({
      businessId: business._id,
      userId: req.user._id,
    });
    if (!mapping) {
      return res.status(409).json({ message: "Link a Google Business location to this business first." });
    }

    const connection = await getConnectedGoogleBusinessAccount(req.user._id);
    if (!connection) {
      return res.status(409).json({ message: "Connect Google Business Profile first." });
    }

    const rawPageToken = typeof req.query.pageToken === "string" ? req.query.pageToken : "";
    if (rawPageToken.length > 2048) {
      return res.status(400).json({ message: "Invalid Google reviews page token." });
    }

    const accessToken = await getGoogleBusinessAccessToken(connection, decryptGoogleBusinessToken);
    const result = await fetchGoogleBusinessReviews(
      accessToken,
      mapping.googleAccountName,
      mapping.googleLocationName,
      rawPageToken
    );

    return res.status(200).json({
      reviews: result.reviews || [],
      averageRating: result.averageRating ?? null,
      totalReviewCount: result.totalReviewCount ?? 0,
      nextPageToken: result.nextPageToken || null,
      locationTitle: mapping.locationTitle,
      source: "google",
    });
  } catch (error) {
    console.error("List Google Business reviews error:", error.response?.data || error.message);
    if (error.response?.status === 401) {
      await GoogleBusinessConnection.updateOne(
        { userId: req.user._id },
        { $set: { status: "reauthorization_required", lastError: "Google authorization needs to be renewed." } }
      );
    }

    const googleStatus = error.response?.status;
    const message = googleStatus === 404
      ? "Google could not find reviews for this location. Confirm the listing is verified and try again."
      : googleStatus === 403
        ? "Google denied access to reviews. Check the account's access and Business Profile API permissions."
        : error.response?.data?.error?.message || safeGoogleError(error);

    return res.status(googleStatus === 403 ? 403 : googleStatus === 404 ? 409 : 502).json({ message });
  }
}

export async function getGoogleBusinessConnection(req, res) {
  try {
    const connection = await GoogleBusinessConnection.findOne({
      userId: req.user._id,
    }).select("googleEmail googleName scopes status connectedAt updatedAt");

    return res.status(200).json({
      connected: connection?.status === "connected",
      connection: connection
        ? {
            googleEmail: connection.googleEmail,
            googleName: connection.googleName,
            scopes: connection.scopes,
            status: connection.status,
            connectedAt: connection.connectedAt,
            updatedAt: connection.updatedAt,
          }
        : null,
    });
  } catch (error) {
    console.error("Get Google Business connection error:", error.message);
    return res.status(500).json({
      message: "Could not load the Google Business Profile connection.",
    });
  }
}

export async function disconnectGoogleBusiness(req, res) {
  try {
    const businesses = await Business.find({ ownerId: req.user._id }).select("_id").lean();
    const businessIds = businesses.map((business) => business._id);
    await Promise.all([
      GoogleBusinessConnection.deleteOne({ userId: req.user._id }),
      GoogleBusinessOAuthState.deleteMany({ userId: req.user._id }),
      SocialAccount.updateMany(
        { businessId: { $in: businessIds }, platform: "google_business" },
        { $set: { status: "disconnected" } }
      ),
    ]);

    return res.status(200).json({
      message: "Google Business Profile disconnected and stored credentials deleted.",
    });
  } catch (error) {
    console.error("Disconnect Google Business error:", error.message);
    return res.status(500).json({
      message: "Could not disconnect Google Business Profile.",
    });
  }
}

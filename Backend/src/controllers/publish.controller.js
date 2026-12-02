import {
    createInstagramMediaContainer,
    publishInstagramMediaContainer,
    getInstagramMediaContainerStatus,
} from "../services/instagram.service.js";
import Post from "../models/post.model.js";
import Business from "../models/business.model.js";
import SocialAccount from "../models/socialAccount.model.js";
import PostPublication from "../models/postPublication.model.js";
import { createFacebookPost } from "../services/facebook.service.js";
import { getSocialAccountToken } from "../services/social-token-crypto.service.js";
import GoogleBusinessConnection from "../models/googleBusinessConnection.model.js";
import GoogleBusinessLocation from "../models/googleBusinessLocation.model.js";
import {
    createGoogleBusinessLocalPost,
    getGoogleBusinessAccessToken,
} from "../services/google-business.service.js";
import { decryptGoogleBusinessToken } from "../services/google-business-crypto.service.js";
import { cleanupPublishedPostMedia } from "../services/published-media-cleanup.service.js";

// Atomically claim only work that has not been published or is not already in flight.
// A "publishing" record is deliberately not reclaimed automatically: the remote platform
// may have accepted the post even if our process lost its response.
async function claimPublication(publicationId) {
    return PostPublication.findOneAndUpdate(
        {
            _id: publicationId,
            status: { $in: ["pending", "failed"] },
        },
        {
            $set: {
                status: "publishing",
                errorCode: null,
                errorMessage: null,
            },
            $inc: { attemptCount: 1 },
        },
        { returnDocument: "after" }
    );
}

async function publishToFacebook(publication, socialAccount, post) {
    const result = await createFacebookPost({
        pageId: socialAccount.platformAccountId,
        pageAccessToken: getSocialAccountToken(socialAccount, "accessToken"),
        message: post.content,
    });

    publication.status = "published";
    publication.externalPostId = result.id;
    publication.errorCode = null;
    publication.errorMessage = null;
    publication.publishedAt = new Date();
    await publication.save();
}

async function publishToInstagram(publication, socialAccount, post) {
    if (!post.mediaUrls || post.mediaUrls.length === 0) {
        throw new Error("Instagram requires at least one media URL");
    }

    const accessToken = getSocialAccountToken(socialAccount, "accessToken");
    const container = await createInstagramMediaContainer({
        instagramAccountId: socialAccount.platformAccountId,
        accessToken,
        imageUrl: post.mediaUrls[0],
        caption: post.content,
    });

    let containerStatus = null;
    for (let attempt = 0; attempt < 10; attempt++) {
        containerStatus = await getInstagramMediaContainerStatus({
            containerId: container.id,
            accessToken,
        });

        if (containerStatus.status_code === "FINISHED") break;
        if (["ERROR", "EXPIRED"].includes(containerStatus.status_code)) {
            throw new Error(containerStatus.status || "Instagram media container failed");
        }

        await new Promise((resolve) => setTimeout(resolve, 2000));
    }

    if (containerStatus?.status_code !== "FINISHED") {
        throw new Error("Instagram media container is not ready");
    }

    const result = await publishInstagramMediaContainer({
        instagramAccountId: socialAccount.platformAccountId,
        accessToken,
        containerId: container.id,
    });

    publication.status = "published";
    publication.externalPostId = result.id;
    publication.errorCode = null;
    publication.errorMessage = null;
    publication.publishedAt = new Date();
    await publication.save();
}

async function publishToGoogleBusiness(publication, socialAccount, post, userId) {
    const [connection, mapping] = await Promise.all([
        GoogleBusinessConnection.findOne({ userId, status: "connected" }).select("+refreshTokenEncrypted"),
        GoogleBusinessLocation.findOne({
            businessId: post.businessId,
            userId,
            googleLocationName: socialAccount.platformAccountId,
        }),
    ]);

    if (!connection) {
        throw new Error("Connect Google Business Profile again before publishing.");
    }
    if (!mapping) {
        throw new Error("Link an active Google Business Profile location to this business before publishing.");
    }

    const accessToken = await getGoogleBusinessAccessToken(
        connection,
        decryptGoogleBusinessToken
    );
    const result = await createGoogleBusinessLocalPost(
        accessToken,
        mapping.googleAccountName,
        mapping.googleLocationName,
        {
            summary: post.content,
            mediaUrl: post.mediaUrls?.[0] || null,
        }
    );

    publication.status = "published";
    publication.externalPostId = result.name || null;
    publication.errorCode = null;
    publication.errorMessage = null;
    publication.publishedAt = new Date();
    await publication.save();
}

const publishPost = async (req, res) => {
    try {
        const { postId, platforms } = req.body;

        if (!postId) {
            return res.status(400).json({ success: false, message: "postId is required" });
        }
        if (!Array.isArray(platforms) || platforms.length === 0) {
            return res.status(400).json({
                success: false,
                message: "platforms must be a non-empty array",
            });
        }

        const post = await Post.findById(postId);
        if (!post) {
            return res.status(404).json({ success: false, message: "Post not found" });
        }

        const business = await Business.findOne({
            _id: post.businessId,
            ownerId: req.user._id,
            isActive: true,
        });
        if (!business) {
            return res.status(403).json({
                success: false,
                message: "You do not have access to this business",
            });
        }

        const requestedPlatforms = [...new Set(platforms)];
        const invalidPlatforms = requestedPlatforms.filter(
            (platform) => !["facebook", "instagram", "google_business"].includes(platform)
        );
        if (invalidPlatforms.length > 0) {
            return res.status(400).json({
                success: false,
                message: "One or more selected platforms are not supported",
            });
        }

        const socialAccounts = await SocialAccount.find({
            businessId: business._id,
            platform: { $in: requestedPlatforms },
            status: "connected",
        });
        if (socialAccounts.length === 0) {
            return res.status(400).json({
                success: false,
                message: "No connected social accounts found for the selected platforms",
            });
        }

        for (const socialAccount of socialAccounts) {
            let publication = await PostPublication.findOne({
                postId: post._id,
                socialAccountId: socialAccount._id,
            });

            if (!publication) {
                try {
                    publication = await PostPublication.create({
                        postId: post._id,
                        socialAccountId: socialAccount._id,
                        platform: socialAccount.platform,
                        status: "pending",
                    });
                } catch (error) {
                    // If another request created it at the same time, load that record.
                    if (error.code !== 11000) throw error;
                    publication = await PostPublication.findOne({
                        postId: post._id,
                        socialAccountId: socialAccount._id,
                    });
                }
            }

            if (publication.status === "published") {
                continue;
            }

            const claimedPublication = await claimPublication(publication._id);
            if (!claimedPublication) {
                // Another request is already publishing this destination, or it has
                // already completed. Do not send a second request to the platform.
                const current = await PostPublication.findById(publication._id);
                continue;
            }

            try {
                if (socialAccount.platform === "facebook") {
                    await publishToFacebook(claimedPublication, socialAccount, post);
                } else if (socialAccount.platform === "instagram") {
                    await publishToInstagram(claimedPublication, socialAccount, post);
                } else if (socialAccount.platform === "google_business") {
                    await publishToGoogleBusiness(claimedPublication, socialAccount, post, req.user._id);
                }
            } catch (error) {
                claimedPublication.status = "failed";
                claimedPublication.errorCode =
                    error.response?.data?.error?.code?.toString() || null;
                claimedPublication.errorMessage =
                    error.response?.data?.error?.message ||
                    error.message ||
                    `${socialAccount.platform} publishing failed`;
                await claimedPublication.save();
            }

        }

        const publications = await PostPublication.find({ postId: post._id });
        const allPublished =
            publications.length > 0 &&
            publications.every((publication) => publication.status === "published");
        const allFinished = publications.every((publication) =>
            ["published", "failed"].includes(publication.status)
        );
        const anyPublished = publications.some(
            (publication) => publication.status === "published"
        );

        if (allPublished) {
            post.status = "published";
        } else if (allFinished && anyPublished) {
            post.status = "partially_published";
        } else if (allFinished) {
            post.status = "failed";
        } else {
            post.status = "processing";
        }
        await post.save();
        if (allPublished) {
            try {
                await cleanupPublishedPostMedia(post._id);
            } catch (error) {
                // Publishing succeeded; a cleanup problem must not report publication failure.
                console.warn("Could not clean up published post media:", error.message || error);
            }
        }

        return res.status(200).json({
            success: true,
            message: "Post publication status updated",
            publications,
        });
    } catch (error) {
        console.error("Publish post error:", error.message || error);
        return res.status(500).json({
            success: false,
            message: "Failed to create post publications",
        });
    }
};


const publishGoogleBusinessPublication = async (req, res) => {
    try {
        const publication = await PostPublication.findById(req.params.publicationId);
        if (!publication || publication.platform !== "google_business") {
            return res.status(404).json({ success: false, message: "Google Business publication not found." });
        }

        const post = await Post.findById(publication.postId);
        if (!post) return res.status(404).json({ success: false, message: "Post not found." });

        const business = await Business.findOne({
            _id: post.businessId,
            ownerId: req.user._id,
            isActive: true,
        });
        if (!business) return res.status(404).json({ success: false, message: "Post not found." });

        const socialAccount = await SocialAccount.findOne({
            _id: publication.socialAccountId,
            businessId: business._id,
            platform: "google_business",
            status: "connected",
        });
        if (!socialAccount) {
            return res.status(409).json({ success: false, message: "Link a Google Business Profile location to this business first." });
        }

        const claimed = await claimPublication(publication._id);
        if (!claimed) {
            const current = await PostPublication.findById(publication._id);
            return res.status(409).json({
                success: false,
                message: "This publication is already published or currently in progress.",
                publication: current,
            });
        }

        try {
            await publishToGoogleBusiness(claimed, socialAccount, post, req.user._id);
            try {
                await cleanupPublishedPostMedia(post._id);
            } catch (error) {
                console.warn("Could not clean up published post media:", error.message || error);
            }
            return res.status(200).json({
                success: true,
                message: "Google Business Profile post published successfully.",
                publication: claimed,
            });
        } catch (error) {
            claimed.status = "failed";
            claimed.errorCode = error.response?.data?.error?.status || error.response?.status?.toString() || null;
            claimed.errorMessage = error.response?.data?.error?.message || error.message || "Google Business Profile publishing failed.";
            await claimed.save();
            return res.status(502).json({
                success: false,
                message: claimed.errorMessage,
                publication: claimed,
            });
        }
    } catch (error) {
        console.error("Google Business publication error:", error.response?.data || error.message || error);
        return res.status(500).json({ success: false, message: "Could not publish to Google Business Profile." });
    }
};

export { publishPost, publishGoogleBusinessPublication };

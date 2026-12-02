import Post from "../models/post.model.js";
import Business from "../models/business.model.js";
import SocialAccount from "../models/socialAccount.model.js";
import PostPublication from "../models/postPublication.model.js";
import { createFacebookPost } from "./facebook.service.js";
import {
    createInstagramMediaContainer,
    publishInstagramMediaContainer,
    getInstagramMediaContainerStatus,
} from "./instagram.service.js";
import { createNotification } from "./notification.service.js";
import { getSocialAccountToken } from "./social-token-crypto.service.js";
import GoogleBusinessConnection from "../models/googleBusinessConnection.model.js";
import GoogleBusinessLocation from "../models/googleBusinessLocation.model.js";
import {
    createGoogleBusinessLocalPost,
    getGoogleBusinessAccessToken,
} from "./google-business.service.js";
import { decryptGoogleBusinessToken } from "./google-business-crypto.service.js";
import { cleanupPublishedPostMedia } from "./published-media-cleanup.service.js";



const MAX_PUBLICATION_ATTEMPTS = 3;
const PROCESSING_STALE_AFTER_MS = 10 * 60 * 1000;

const processScheduledPosts = async () => {
    try {
        const now = new Date();
        const staleProcessingBefore = new Date(
            now.getTime() - PROCESSING_STALE_AFTER_MS
        );

        // Retry any previous Cloudinary cleanup failures without republishing posts.
        const cleanupCandidates = await Post.find({
            status: "published",
            mediaCleanupAt: null,
            mediaUrls: { $ne: [] },
        }).select("_id").limit(50).lean();
        for (const candidate of cleanupCandidates) {
            try {
                await cleanupPublishedPostMedia(candidate._id);
            } catch (error) {
                console.warn("Could not retry published media cleanup:", error.message || error);
            }
        }

        // Read candidate IDs only. Each post is claimed atomically immediately
        // before processing so overlapping worker runs cannot publish it twice.
        const candidates = await Post.find({
            status: { $in: ["scheduled", "processing"] },
            scheduledAt: { $lte: now },
        })
            .select("_id")
            .lean();

        if (candidates.length === 0) {
            return;
        }

        console.log(`Found ${candidates.length} scheduled post candidate(s)`);

        for (const candidate of candidates) {
            const post = await Post.findOneAndUpdate(
                {
                    _id: candidate._id,
                    scheduledAt: { $lte: now },
                    $or: [
                        { status: "scheduled" },
                        {
                            status: "processing",
                            processingStartedAt: { $lte: staleProcessingBefore },
                        },
                        {
                            status: "processing",
                            processingStartedAt: null,
                        },
                    ],
                },
                {
                    $set: {
                        status: "processing",
                        processingStartedAt: new Date(),
                    },
                },
                { returnDocument: "after" }
            );

            // Another worker claimed this post first, or it is not stale yet.
            if (!post) {
                continue;
            }

            try {

                const business = await Business.findOne({
                    _id: post.businessId,
                    isActive: true,
                });

                if (!business) {
                    post.status = "failed";
                    await post.save();
                    continue;
                }

                const socialAccounts = await SocialAccount.find({
                    businessId: business._id,
                    platform: {
                        $in: post.platforms,
                    },
                    status: "connected",
                });

                if (socialAccounts.length === 0) {
                    post.status = "failed";
                    await post.save();

                    await createNotification({
                        userId: business.ownerId,
                        businessId: business._id,
                        type: "post_failed",
                        title: "Scheduled post failed",
                        message: `Your scheduled post "${post.title}" could not be published because no connected accounts were found for the selected platforms.`,
                    });

                    console.error(
                        `No connected social accounts found for scheduled post ${post._id}`
                    );

                    continue;
                }

                for (const socialAccount of socialAccounts) {
                    let publication = await PostPublication.findOne({
                        postId: post._id,
                        socialAccountId: socialAccount._id,
                    });

                    if (!publication) {
                        publication = await PostPublication.create({
                            postId: post._id,
                            socialAccountId: socialAccount._id,
                            platform: socialAccount.platform,
                            status: "pending",
                        });
                    }

                    if (publication.status === "published") {
                        continue;
                    }

                    try {
                        publication.status = "publishing";
                        publication.attemptCount += 1;
                        await publication.save();

                        if (socialAccount.platform === "facebook") {
                            const result = await createFacebookPost({
                                pageId: socialAccount.platformAccountId,
                                pageAccessToken: getSocialAccountToken(socialAccount, "accessToken"),
                                message: post.content,
                            });

                            publication.status = "published";
                            publication.externalPostId = result.id;
                        }

                        if (socialAccount.platform === "instagram") {
                            if (
                                !post.mediaUrls ||
                                post.mediaUrls.length === 0
                            ) {
                                throw new Error(
                                    "Instagram requires at least one media URL"
                                );
                            }

                            const container =
                                await createInstagramMediaContainer({
                                    instagramAccountId:
                                        socialAccount.platformAccountId,
                                    accessToken:
                                        getSocialAccountToken(socialAccount, "accessToken"),
                                    imageUrl: post.mediaUrls[0],
                                    caption: post.content,
                                });

                            let containerStatus = null;

                            for (let attempt = 0; attempt < 10; attempt++) {
                                containerStatus =
                                    await getInstagramMediaContainerStatus({
                                        containerId: container.id,
                                        accessToken:
                                            getSocialAccountToken(socialAccount, "accessToken"),
                                    });

                                if (
                                    containerStatus.status_code === "FINISHED"
                                ) {
                                    break;
                                }

                                if (
                                    containerStatus.status_code === "ERROR" ||
                                    containerStatus.status_code === "EXPIRED"
                                ) {
                                    throw new Error(
                                        containerStatus.status ||
                                        "Instagram media container failed"
                                    );
                                }

                                await new Promise((resolve) =>
                                    setTimeout(resolve, 2000)
                                );
                            }

                            if (
                                containerStatus?.status_code !== "FINISHED"
                            ) {
                                throw new Error(
                                    "Instagram media container is not ready"
                                );
                            }

                            const result =
                                await publishInstagramMediaContainer({
                                    instagramAccountId:
                                        socialAccount.platformAccountId,
                                    accessToken:
                                        getSocialAccountToken(socialAccount, "accessToken"),
                                    containerId: container.id,
                                });

                            publication.status = "published";
                            publication.externalPostId = result.id;
                        }

                        if (socialAccount.platform === "google_business") {
                            const [connection, mapping] = await Promise.all([
                                GoogleBusinessConnection.findOne({
                                    userId: business.ownerId,
                                    status: "connected",
                                }).select("+refreshTokenEncrypted"),
                                GoogleBusinessLocation.findOne({
                                    businessId: business._id,
                                    userId: business.ownerId,
                                    googleLocationName: socialAccount.platformAccountId,
                                }),
                            ]);

                            if (!connection) {
                                throw new Error("Connect Google Business Profile again before publishing.");
                            }
                            if (!mapping) {
                                throw new Error("Link an active Google Business Profile location before publishing.");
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
                        }

                        publication.errorCode = null;
                        publication.errorMessage = null;
                        publication.publishedAt = new Date();

                        await publication.save();
                    } catch (error) {
                        publication.status = "failed";
                        publication.errorCode =
                            error.response?.data?.error?.code?.toString() ||
                            null;
                        publication.errorMessage =
                            error.response?.data?.error?.message ||
                            error.message ||
                            "Scheduled publishing failed";

                        await publication.save();

                        console.error(
                            `Failed to publish scheduled post ${post._id} to ${socialAccount.platform}:`,
                            error.message
                        );
                    }
                }


                const publications = await PostPublication.find({
                    postId: post._id,
                });

                const allPublished =
                    publications.length > 0 &&
                    publications.every(
                        (publication) => publication.status === "published"
                    );

                const anyPublished = publications.some(
                    (publication) => publication.status === "published"
                );

                const retriesExhausted = publications.some(
                    (publication) =>
                        publication.status === "failed" &&
                        publication.attemptCount >= MAX_PUBLICATION_ATTEMPTS
                );

                if (allPublished) {
                    post.status = "published";
                    await post.save();
                    try {
                        await cleanupPublishedPostMedia(post._id);
                    } catch (error) {
                        // Cleanup must never turn a successfully published post into a failure.
                        console.warn("Could not clean up published post media:", error.message || error);
                    }

                    await createNotification({
                        userId: business.ownerId,
                        businessId: business._id,
                        type: "post_published",
                        title: "Post published successfully",
                        message: `Your scheduled post "${post.title}" was published successfully.`,
                    });
                } else if (retriesExhausted) {
                    post.status = anyPublished
                        ? "partially_published"
                        : "failed";

                    await post.save();

                    if (post.status === "partially_published") {
                        await createNotification({
                            userId: business.ownerId,
                            businessId: business._id,
                            type: "post_partially_published",
                            title: "Post partially published",
                            message: `Your post "${post.title}" was published on some platforms but failed on others after ${MAX_PUBLICATION_ATTEMPTS} attempts.`,
                        });
                    } else {
                        await createNotification({
                            userId: business.ownerId,
                            businessId: business._id,
                            type: "post_failed",
                            title: "Scheduled post failed",
                            message: `Your scheduled post "${post.title}" failed to publish after ${MAX_PUBLICATION_ATTEMPTS} attempts.`,
                        });
                    }

                    console.error(
                        `Scheduled post ${post._id} ended with status: ${post.status}`
                    );
                }

            } catch (error) {
                post.status = "failed";
                await post.save();

                console.error(
                    `Failed to process scheduled post ${post._id}:`,
                    error.message
                );
            }
        }
    } catch (error) {
        console.error(
            "Scheduled post processor error:",
            error.message || error
        );
    }
};

export {
    processScheduledPosts,
};
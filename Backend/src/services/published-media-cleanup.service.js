import Post from "../models/post.model.js";
import PostPublication from "../models/postPublication.model.js";
import Business from "../models/business.model.js";
import { deleteCloudinaryImage } from "./media-storage.service.js";

const isCloudinaryImage = (url) =>
    typeof url === "string" && url.startsWith("https://res.cloudinary.com/");

// Delete only after every platform selected on the post has a successful
// publication record. Failed, pending, or missing destinations retain media.
export async function cleanupPublishedPostMedia(postId) {
    const post = await Post.findById(postId);
    if (!post || post.mediaCleanupAt || !post.mediaUrls?.length) {
        return { cleaned: 0, skipped: true };
    }

    const expectedPlatforms = [...new Set(post.platforms || [])];
    if (!expectedPlatforms.length) return { cleaned: 0, skipped: true };

    const publications = await PostPublication.find({ postId: post._id });
    const everyPlatformPublished = expectedPlatforms.every((platform) =>
        publications.some((publication) => publication.platform === platform)
    );
    if (
        !everyPlatformPublished ||
        publications.some((publication) => publication.status !== "published")
    ) {
        return { cleaned: 0, skipped: true };
    }

    const business = await Business.findById(post.businessId).select("_id ownerId");
    if (!business) return { cleaned: 0, skipped: true };

    const retainedUrls = [];
    let cleaned = 0;
    let failed = false;

    for (const mediaUrl of post.mediaUrls) {
        if (!isCloudinaryImage(mediaUrl)) {
            retainedUrls.push(mediaUrl);
            continue;
        }

        // An asset reused by another draft/post must remain available.
        const reused = await Post.exists({
            _id: { $ne: post._id },
            mediaUrls: mediaUrl,
        });
        if (reused) {
            retainedUrls.push(mediaUrl);
            continue;
        }

        try {
            const deleted = await deleteCloudinaryImage(mediaUrl, business);
            if (deleted) cleaned += 1;
            else retainedUrls.push(mediaUrl);
        } catch (error) {
            failed = true;
            retainedUrls.push(mediaUrl);
            console.warn("Cloudinary post-media cleanup failed:", error.message || error);
        }
    }

    post.mediaUrls = retainedUrls;
    if (!failed) post.mediaCleanupAt = new Date();
    await post.save();

    return { cleaned, skipped: false, retryRequired: failed };
}

import mongoose from "mongoose";

const postSchema = new mongoose.Schema(
    {
        businessId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Business",
            required: true,
        },

        title: {
            type: String,
            trim: true,
            default: null,
        },

        content: {
            type: String,
            required: true,
            trim: true,
        },

        mediaUrls: {
            type: [String],
            default: [],
        },

        postType: {
            type: String,
            enum: ["social_post", "advertisement"],
            default: "social_post",
        },

        platforms: {
            type: [String],
            enum: ["facebook", "instagram", "google_business"],
            default: ["facebook", "instagram"],
        },

        status: {
            type: String,
            enum: [
                "draft",
                "scheduled",
                "processing",
                "published",
                "partially_published",
                "failed",
            ],
            default: "draft",
        },

        scheduledAt: {
            type: Date,
            default: null,
        },

        // Timestamp used to recover posts abandoned by a crashed worker.
        processingStartedAt: {
            type: Date,
            default: null,
        },

        // Set after successful publication media cleanup; null means cleanup can be retried.
        mediaCleanupAt: {
            type: Date,
            default: null,
        },
    },
    {
        timestamps: true,
    }
);

const Post = mongoose.model("Post", postSchema);

export default Post;
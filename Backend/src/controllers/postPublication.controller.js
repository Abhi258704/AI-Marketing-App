import PostPublication from "../models/postPublication.model.js";
import Post from "../models/post.model.js";
import SocialAccount from "../models/socialAccount.model.js";
import Business from "../models/business.model.js";




const getPublicationHistory = async (req, res) => {
    try {
        const { businessId, status, platform, page = "1", limit = "20" } = req.query;

        if (!businessId || !/^[a-fA-F0-9]{24}$/.test(businessId)) {
            return res.status(400).json({
                success: false,
                message: "A valid businessId is required",
            });
        }

        const business = await Business.findOne({
            _id: businessId,
            ownerId: req.user._id,
            isActive: true,
        }).select("_id");

        if (!business) {
            return res.status(404).json({
                success: false,
                message: "Business not found",
            });
        }

        const allowedStatuses = ["pending", "publishing", "published", "failed"];
        const allowedPlatforms = ["google_business", "instagram", "facebook"];

        if (status && !allowedStatuses.includes(status)) {
            return res.status(400).json({
                success: false,
                message: "Invalid publication status",
            });
        }

        if (platform && !allowedPlatforms.includes(platform)) {
            return res.status(400).json({
                success: false,
                message: "Invalid publication platform",
            });
        }

        const parsedPage = Number.parseInt(page, 10);
        const parsedLimit = Number.parseInt(limit, 10);

        if (
            !Number.isInteger(parsedPage) || parsedPage < 1 ||
            !Number.isInteger(parsedLimit) || parsedLimit < 1
        ) {
            return res.status(400).json({
                success: false,
                message: "page and limit must be positive integers",
            });
        }

        const safeLimit = Math.min(parsedLimit, 100);
        const posts = await Post.find({ businessId: business._id }).select("_id").lean();
        const postIds = posts.map((post) => post._id);

        const filter = { postId: { $in: postIds } };
        if (status) filter.status = status;
        if (platform) filter.platform = platform;

        const [publications, total] = await Promise.all([
            PostPublication.find(filter)
                .populate({
                    path: "postId",
                    select: "title content mediaUrls status scheduledAt createdAt",
                })
                .populate({
                    path: "socialAccountId",
                    select: "platform accountName platformAccountId status",
                })
                .sort({ createdAt: -1, _id: -1 })
                .skip((parsedPage - 1) * safeLimit)
                .limit(safeLimit)
                .lean(),
            PostPublication.countDocuments(filter),
        ]);

        return res.status(200).json({
            success: true,
            publications,
            pagination: {
                page: parsedPage,
                limit: safeLimit,
                total,
                totalPages: Math.ceil(total / safeLimit),
            },
        });
    } catch (error) {
        console.error("Get publication history error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to fetch publication history",
        });
    }
};

const createPublication = async (req, res) => {
    try {
        const {
            postId,
            socialAccountId,
        } = req.body;

        if (!postId || !socialAccountId) {
            return res.status(400).json({
                success: false,
                message: "postId and socialAccountId are required",
            });
        }

        const post = await Post.findById(postId);

        if (!post) {
            return res.status(404).json({
                success: false,
                message: "Post not found",
            });
        }

        const business = await Business.findOne({
            _id: post.businessId,
            ownerId: req.user._id,
            isActive: true,
        });

        if (!business) {
            return res.status(404).json({
                success: false,
                message: "Post not found",
            });
        }

        const socialAccount = await SocialAccount.findOne({
            _id: socialAccountId,
            businessId: post.businessId,
            status: "connected",
        });

        if (!socialAccount) {
            return res.status(404).json({
                success: false,
                message: "Social account not found or not connected",
            });
        }

        const existingPublication = await PostPublication.findOne({
            postId,
            socialAccountId,
        });

        if (existingPublication) {
            return res.status(409).json({
                success: false,
                message: "Publication already exists for this social account",
                publication: existingPublication,
            });
        }

        const publication = await PostPublication.create({
            postId,
            socialAccountId,
            platform: socialAccount.platform,
            status: "pending",
        });

        return res.status(201).json({
            success: true,
            message: "Publication created successfully",
            publication,
        });
    } catch (error) {
        console.error("Create publication error:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to create publication",
        });
    }
};




export {
    createPublication,
    getPublicationHistory,
};
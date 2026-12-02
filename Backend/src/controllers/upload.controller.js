import mongoose from "mongoose";
import Business from "../models/business.model.js";
import { uploadImageToCloudinary } from "../services/media-storage.service.js";

const MAX_IMAGE_SIZE_BYTES = 8 * 1024 * 1024;

const uploadBusinessImage = async (req, res) => {
    try {
        const { businessId } = req.params;
        if (!businessId || !mongoose.isValidObjectId(businessId)) {
            return res.status(400).json({ success: false, message: "A valid businessId is required" });
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
            return res.status(400).json({ success: false, message: "Choose an image file before uploading" });
        }
        if (req.body.length > MAX_IMAGE_SIZE_BYTES) {
            return res.status(413).json({ success: false, message: "Each image must be 8 MB or smaller" });
        }

        const business = await Business.findOne({
            _id: businessId,
            ownerId: req.user._id,
            isActive: true,
        }).select("_id ownerId");
        if (!business) {
            return res.status(404).json({ success: false, message: "Business not found" });
        }

        const mimeType = req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
        const mediaUrl = await uploadImageToCloudinary(req.body, mimeType, business, req.headers["x-file-name"] || "post-image");

        return res.status(201).json({
            success: true,
            message: "Image uploaded to Cloudinary",
            mediaUrl,
            maxFileSizeBytes: MAX_IMAGE_SIZE_BYTES,
        });
    } catch (error) {
        console.error("Cloudinary image upload error:", error.message || error);
        const status = /8 MB/.test(error.message) ? 413 : /valid JPG|Unsupported file/.test(error.message) ? 415 : 502;
        return res.status(status).json({
            success: false,
            message: error.message || "Could not upload the image",
        });
    }
};

export { uploadBusinessImage };

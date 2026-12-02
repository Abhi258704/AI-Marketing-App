import { createHash, randomUUID } from "node:crypto";

const ALLOWED_IMAGE_FORMATS = "jpg,jpeg,png";
const MAX_IMAGE_SIZE_BYTES = 8 * 1024 * 1024;

function createCloudinarySignature(params, apiSecret) {
    const payload = Object.keys(params)
        .sort()
        .map((key) => `${key}=${params[key]}`)
        .join("&");

    return createHash("sha1").update(`${payload}${apiSecret}`).digest("hex");
}

function getCloudinaryConfig() {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;

    if (!cloudName || !apiKey || !apiSecret) {
        throw new Error("Cloudinary is not configured. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET to Backend/.env.");
    }

    return { cloudName, apiKey, apiSecret };
}

export async function uploadImageToCloudinary(buffer, mimeType, business, originalName = "image") {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw new Error("Choose an image file before uploading.");
    }
    if (buffer.length > MAX_IMAGE_SIZE_BYTES) {
        throw new Error("Each image must be 8 MB or smaller.");
    }

    const isPng = mimeType === "image/png" &&
        buffer.length >= 8 &&
        buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isJpeg = mimeType === "image/jpeg" &&
        buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;

    if (!isPng && !isJpeg) {
        throw new Error("Unsupported file. Choose a valid JPG or PNG image.");
    }

    if (!business?._id || !business?.ownerId) {
        throw new Error("A valid business is required to store this image.");
    }
    if (typeof FormData === "undefined" || typeof Blob === "undefined") {
        throw new Error("Server-side uploads require Node.js 20 or later.");
    }

    const { cloudName, apiKey, apiSecret } = getCloudinaryConfig();
    const timestamp = Math.round(Date.now() / 1000);
    const params = {
        timestamp,
        folder: `ai-marketing-platform/${business.ownerId}/${business._id}`,
        public_id: `image_${randomUUID()}`,
        allowed_formats: ALLOWED_IMAGE_FORMATS,
        overwrite: false,
    };
    const formData = new FormData();
    const extension = isPng ? "png" : "jpg";

    formData.append("file", new Blob([buffer], { type: mimeType }), `${String(originalName).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60)}.${extension}`);
    formData.append("api_key", apiKey);
    formData.append("signature", createCloudinarySignature(params, apiSecret));
    for (const [key, value] of Object.entries(params)) {
        formData.append(key, String(value));
    }

    let response;
    try {
        response = await fetch(
            `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
            { method: "POST", body: formData, signal: AbortSignal.timeout(60000) }
        );
    } catch {
        throw new Error("Could not reach Cloudinary. Please try again.");
    }

    const result = await response.json().catch(() => null);
    if (!response.ok) {
        throw new Error(result?.error?.message || "Cloudinary could not store the image.");
    }
    if (typeof result?.secure_url !== "string" || !result.secure_url.startsWith("https://res.cloudinary.com/")) {
        throw new Error("Cloudinary returned an invalid image URL.");
    }

    return result.secure_url;
}

export async function deleteCloudinaryImage(mediaUrl, business) {
    if (typeof mediaUrl !== "string" || !business?._id || !business?.ownerId) return false;

    let publicId;
    try {
        const parsed = new URL(mediaUrl);
        if (parsed.hostname !== "res.cloudinary.com") return false;
        const segments = parsed.pathname.split("/").filter(Boolean);
        const uploadIndex = segments.indexOf("upload");
        if (segments[uploadIndex - 1] !== "image" || uploadIndex < 0) return false;
        let assetSegments = segments.slice(uploadIndex + 1);
        if (assetSegments[0] && /^v\d+$/.test(assetSegments[0])) assetSegments = assetSegments.slice(1);
        if (!assetSegments.length) return false;
        assetSegments[assetSegments.length - 1] = assetSegments[assetSegments.length - 1].replace(/\.[^.]+$/, "");
        publicId = assetSegments.join("/");
    } catch {
        return false;
    }

    const expectedFolder = `ai-marketing-platform/${business.ownerId}/${business._id}/`;
    if (!publicId.startsWith(expectedFolder)) {
        throw new Error("This image does not belong to the selected business.");
    }

    const { cloudName, apiKey, apiSecret } = getCloudinaryConfig();
    const timestamp = Math.round(Date.now() / 1000);
    const params = { public_id: publicId, timestamp };
    const formData = new URLSearchParams({
        public_id: publicId,
        timestamp: String(timestamp),
        api_key: apiKey,
        signature: createCloudinarySignature(params, apiSecret),
    });
    const response = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/destroy`,
        { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: formData }
    );
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.result === "error") {
        throw new Error(result?.error?.message || "Cloudinary could not delete the image.");
    }
    return result?.result === "ok" || result?.result === "not found";
}

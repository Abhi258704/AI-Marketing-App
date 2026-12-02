# Cloudinary image storage

All post-editor and AI-generated images are uploaded to Cloudinary immediately. The backend does not stage image files on its local filesystem.

## Configure Cloudinary

Add these values to `Backend/.env`:

```dotenv
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
```

The API secret is used only by the backend. Do not add it to frontend environment variables or commit `.env`.

## Upload flow

1. The authenticated user uploads a JPG or PNG for a business.
2. The backend verifies business ownership, validates the file signature and 8 MB size limit, then uploads it to Cloudinary.
3. The returned Cloudinary `secure_url` is saved in the post or Content Studio draft.
4. Scheduled and instant publishing use the same permanent Cloudinary URL. No local-file promotion step is required.

AI-generated campaign artwork and composed posters are also uploaded directly to the business's Cloudinary folder.

## Limits and behavior

- JPG and PNG only.
- 8 MB maximum per image.
- Up to 10 images per post.
- Images are stored under `ai-marketing-platform/<userId>/<businessId>/`.
- After every selected platform/account has successfully published, the backend deletes the post's Cloudinary images and removes those URLs from the post record. Failed, pending, or missing destinations keep the images so publishing can be retried.
- Images reused by another post or draft are retained. If Cloudinary cleanup temporarily fails, the scheduled worker retries it without republishing the post.
- Deleting a draft or an unpublished post does not automatically delete its Cloudinary assets.
- Content Studio may delete intermediate or explicitly discarded generated images; this is separate from published-post retention.
- Instagram currently publishes only the first image. Facebook publishing remains text-only.

## Deployment note

Because uploads go directly from the authenticated backend to Cloudinary, the app does not depend on Render's ephemeral local filesystem or a persistent disk for post media.

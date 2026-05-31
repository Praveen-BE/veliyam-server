import express from "express";
import multer from "multer";
import {
  S3Client,
  DeleteObjectCommand,
  DeleteObjectsCommand,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import userAuth from "../middleware/auth.js";
import dotenv from "dotenv";

const imageRouter = express.Router();

dotenv.config();

// ============================================
// R2 Client
// ============================================
const s3Client = new S3Client({
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  },
  endpoint: `https://${process.env.CF_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  region: "auto",
  requestHandler: new NodeHttpHandler({
    connectionTimeout: 30000,
    requestTimeout: 120000,
  }),
});

// ============================================
// Multer — memory storage, images only, 5MB max
// ============================================
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif"];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Invalid file type. Only JPG, PNG, WEBP, GIF allowed."));
    }
  },
});

// ============================================
// Helper: delete one file from R2
// ============================================
const deleteFromR2 = async (cloudflareId) => {
  await s3Client.send(
    new DeleteObjectCommand({
      Bucket: process.env.CF_BUCKET_NAME,
      Key: cloudflareId,
    }),
  );
};

// ============================================
// Helper: delete multiple files from R2 in one request
// R2 supports up to 1000 keys per batch delete
// ============================================
export const batchDeleteFromR2 = async (cloudflareIds) => {
  if (!cloudflareIds.length) return;

  await s3Client.send(
    new DeleteObjectsCommand({
      Bucket: process.env.CF_BUCKET_NAME,
      Delete: {
        Objects: cloudflareIds.map((Key) => ({ Key })),
        Quiet: true, // don't return success list, only errors
      },
    }),
  );
};

// ============================================
// POST /images/upload
// Upload image to R2 and store record in DB
// Body (multipart): file, postId?
// ============================================
imageRouter.post(
  "/upload",
  userAuth,
  upload.single("file"),
  async (req, res) => {
    const client = await req.app.locals.pool.connect();
    try {
      if (!req.file) {
        return res.status(400).json({ error: "No file provided" });
      }

      const { postId, language_code, cover_image_alt_tag } = req.body;
      const userId = req.user.id;
      const timestamp = Date.now();
      // console.log(req.body);

      const sanitizedName = req.file.originalname
        .split(".")[0]
        .replace(/[^a-z0-9]/gi, "_")
        .toLowerCase();

      const customId = `blog/post_${postId || "draft"}/u${userId}_${timestamp}_${sanitizedName}`;

      // Upload to R2
      await new Upload({
        client: s3Client,
        params: {
          Bucket: process.env.CF_BUCKET_NAME,
          Key: customId,
          Body: req.file.buffer,
          ContentType: req.file.mimetype,
        },
        queueSize: 4,
        partSize: 1024 * 1024 * 5,
      }).done();

      const cdnUrl = `${process.env.R2_PUBLIC_URL}/${customId}`;

      // Store record in images table
      await client.query(
        `INSERT INTO images (cloudflare_id, post_id, user_id, url)
         VALUES ($1, $2, $3, $4)`,
        [customId, postId || null, userId, cdnUrl],
      );

      // Update cover_image + alt_tag in post_translations
      if (postId && language_code) {
        await client.query(
          `UPDATE post_translations
           SET cover_image = $1,
               cover_image_alt_tag = $2,
               updated_at = NOW()
           WHERE post_id = $3 AND language_code = $4`,
          [cdnUrl, cover_image_alt_tag || null, postId, language_code],
        );
      }

      res.json({
        success: true,
        url: cdnUrl,
        coverImgAlt: cover_image_alt_tag,
        id: customId,
      });
    } catch (err) {
      console.error("R2 Upload Error:", err);
      res.status(500).json({ error: "Upload failed" });
    } finally {
      client.release();
    }
  },
);

// ============================================
// PATCH /images/profile-picture/localized
// Partially update localized profile assets
// ============================================
imageRouter.patch(
  "/profile-picture/localized",
  userAuth,
  upload.single("file"),
  async (req, res) => {
    const client = await req.app.locals.pool.connect();
    try {
      if (!req.file) {
        return res.status(400).json({ error: "No file provided" });
      }

      const { language_code } = req.body;
      const userId = req.user.id;
      const timestamp = Date.now();

      // 1. Check if a translation row already exists, and get the old image ID
      const { rows: existingRows } = await client.query(
        `SELECT profile_picture_r2_id, display_name 
         FROM user_translations 
         WHERE user_id = $1 AND language_code = $2`,
        [userId, language_code],
      );

      const oldR2Id = existingRows[0]?.profile_picture_r2_id;

      // 2. Resolve what display_name to use for the INSERT fallback
      let displayNameToInsert = existingRows[0]?.display_name;

      if (!displayNameToInsert) {
        // If no translation row exists, fall back to the main users table name
        const { rows: userRows } = await client.query(
          "SELECT display_name FROM users WHERE id = $1",
          [userId],
        );
        displayNameToInsert = userRows[0]?.display_name || "User";
      }

      // 3. Generate path and upload to R2
      const sanitizedName = req.file.originalname
        .split(".")[0]
        .replace(/[^a-z0-9]/gi, "_")
        .toLowerCase();

      const customId = `avatars/u${userId}_${language_code}_${timestamp}_${sanitizedName}`;

      await new Upload({
        client: s3Client,
        params: {
          Bucket: process.env.CF_BUCKET_NAME,
          Key: customId,
          Body: req.file.buffer,
          ContentType: req.file.mimetype,
        },
        queueSize: 4,
        partSize: 1024 * 1024 * 5,
      }).done();

      const cdnUrl = `${process.env.R2_PUBLIC_URL}/${customId}`;

      // 4. Execute the UPSERT safely with a guaranteed display_name
      await client.query(
        `INSERT INTO user_translations (user_id, language_code, display_name, profile_picture_url, profile_picture_r2_id, updated_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (user_id, language_code) 
         DO UPDATE SET 
           profile_picture_url = EXCLUDED.profile_picture_url,
           profile_picture_r2_id = EXCLUDED.profile_picture_r2_id,
           updated_at = NOW()`,
        [userId, language_code, displayNameToInsert, cdnUrl, customId],
      );

      // 5. Storage clean up
      if (oldR2Id) {
        try {
          await deleteFromR2(oldR2Id);
        } catch (deleteErr) {
          console.error("Failed to delete old avatar from R2:", deleteErr);
        }
      }

      res.json({ success: true, url: cdnUrl });
    } catch (err) {
      console.error("Localized profile picture patch error:", err);
      res.status(500).json({ error: "Failed to update profile picture" });
    } finally {
      client.release();
    }
  },
);

// ============================================
// DELETE /images/:cloudflareId
// Delete a single image from R2 + DB
// Only the uploader or an admin can delete
// ============================================
imageRouter.delete("/:cloudflareId", userAuth, async (req, res) => {
  const client = await req.app.locals.pool.connect();
  try {
    // cloudflareId contains slashes so encode it: blog%2Fpost_1%2F...
    const cloudflareId = decodeURIComponent(req.params.cloudflareId);
    const userId = req.user.id;
    const isAdmin = req.user.role === "admin";

    // Check the image exists and belongs to this user
    const { rows } = await client.query(
      "SELECT cloudflare_id, user_id FROM images WHERE cloudflare_id = $1",
      [cloudflareId],
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: "Image not found" });
    }

    if (!isAdmin && rows[0].user_id !== userId) {
      return res
        .status(403)
        .json({ error: "Not authorized to delete this image" });
    }

    // Delete from R2 first — if this fails we don't touch the DB
    await deleteFromR2(cloudflareId);

    // Then remove the DB record
    await client.query("DELETE FROM images WHERE cloudflare_id = $1", [
      cloudflareId,
    ]);

    res.json({ success: true, message: "Image deleted" });
  } catch (err) {
    console.error("Image delete error:", err);
    res.status(500).json({ error: "Failed to delete image" });
  } finally {
    client.release();
  }
});

// ============================================
// DELETE /images/post/:postId
// Delete ALL images for a post from R2 + DB
// Called internally when a post is deleted
// This is what makes "delete post → delete R2 files" work
// ============================================
imageRouter.delete("/post/:postId", userAuth, async (req, res) => {
  const client = await req.app.locals.pool.connect();
  try {
    const { postId } = req.params;
    const userId = req.user.id;
    const isAdmin = req.user.role === "admin";

    // Verify the user owns the post (or is admin)
    const { rows: postRows } = await client.query(
      "SELECT author_id FROM posts WHERE id = $1",
      [postId],
    );

    if (postRows.length === 0) {
      return res.status(404).json({ error: "Post not found" });
    }

    if (!isAdmin && postRows[0].author_id !== userId) {
      return res.status(403).json({ error: "Not authorized" });
    }

    // Get all cloudflare_ids for this post
    const { rows: imageRows } = await client.query(
      "SELECT cloudflare_id FROM images WHERE post_id = $1",
      [postId],
    );

    if (imageRows.length > 0) {
      const ids = imageRows.map((r) => r.cloudflare_id);

      // Batch delete from R2 in one request
      await batchDeleteFromR2(ids);
    }

    // DB rows are removed by ON DELETE CASCADE when the post is deleted
    // but if you're calling this standalone, clean up explicitly
    await client.query("DELETE FROM images WHERE post_id = $1", [postId]);

    res.json({
      success: true,
      message: `Deleted ${imageRows.length} image(s) from storage`,
    });
  } catch (err) {
    console.error("Batch image delete error:", err);
    res.status(500).json({ error: "Failed to delete post images" });
  } finally {
    client.release();
  }
});

export default imageRouter;

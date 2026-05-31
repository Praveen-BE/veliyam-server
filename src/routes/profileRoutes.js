import express from "express";
import "dotenv/config";
import jwt from "jsonwebtoken";

import pool from "../config/database.js";
const profileRouter = express.Router();

// ============================================
// GET /profile/me
// Get the authenticated user's profile
// Uses token from cookie
// ============================================
profileRouter.get("/me/:lang", async (req, res) => {
  const { lang } = req.params;
  const { token } = req.cookies;

  if (!token) {
    return res.status(401).json({ error: "No token found" });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const { id } = decoded; // always use id, not email (signup token only has id)

    // const lang = req.headers["accept-language"]?.split(",")[0]?.trim() || "en";

    const { rows } = await pool.query(
      `SELECT
         u.id,
         u.email,
         u.role,
         u.created_at,
         u.updated_at,
         COALESCE(req.display_name, def.display_name) AS display_name,
         COALESCE(req.bio,          def.bio)          AS bio,
         COALESCE(req.language_code, def.language_code) AS language_code,
        COALESCE(req.profile_picture_url, def.profile_picture_url) AS profile_picture_url
       FROM users u
       LEFT JOIN user_translations req
         ON req.user_id = u.id AND req.language_code = $2
       LEFT JOIN user_translations def
         ON def.user_id = u.id AND def.is_default = TRUE
       WHERE u.id = $1
       LIMIT 1`,
      [id, lang],
    );

    if (!rows[0]) {
      return res.status(404).json({ error: "User not found" });
    }

    const user = rows[0];

    res.json({
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        display_name: user.display_name,
        profile_picture_url: user?.profile_picture_url,
        bio: user?.bio,
        language_code: user.language_code,
        created_at: user?.created_at,
      },
    });
  } catch (err) {
    return res.status(403).json({ error: "Invalid or expired token" });
  }
});

// ============================================
// PATCH /profile/me
// Edit the authenticated user's profile
// ============================================
profileRouter.patch("/me", async (req, res) => {
  const { token } = req.cookies;
  // console.log("hitted");

  if (!token) {
    return res.status(401).json({ error: "No token found" });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const { id } = decoded;

    const { display_name, bio, language_code } = req.body;

    // Validate input (optional: add stricter validation as needed)
    if (!display_name && !bio && !language_code) {
      return res.status(400).json({ error: "No fields to update" });
    }

    // Check if user exists
    const { rows: userRows } = await pool.query(
      `SELECT id FROM users WHERE id = $1 LIMIT 1`,
      [id],
    );
    if (!userRows[0]) {
      return res.status(404).json({ error: "User not found" });
    }

    // Upsert translation row for this user & language
    await pool.query(
      `INSERT INTO user_translations (user_id, language_code, display_name, bio, is_default)
       VALUES ($1, $2, $3, $4, FALSE)
       ON CONFLICT (user_id, language_code)
       DO UPDATE SET
         display_name = COALESCE($3, user_translations.display_name),
         bio          = COALESCE($4, user_translations.bio),
         updated_at   = NOW()`,
      [id, language_code || "en", display_name || null, bio || null],
    );

    // Fetch updated profile
    const { rows } = await pool.query(
      `SELECT
         u.id,
         u.role,
         u.email,
         u.created_at,
         u.updated_at,
         COALESCE(req.display_name, def.display_name) AS display_name,
         COALESCE(req.bio,          def.bio)          AS bio,
         COALESCE(req.language_code, def.language_code) AS language_code,
         COALESCE(req.profile_picture_url, def.profile_picture_url) AS profile_picture_url
       FROM users u
       LEFT JOIN user_translations req
         ON req.user_id = u.id AND req.language_code = $2
       LEFT JOIN user_translations def
         ON def.user_id = u.id AND def.is_default = TRUE
       WHERE u.id = $1
       LIMIT 1`,
      [id, language_code || "en"],
    );

    const user = rows[0];

    res.json({
      user: {
        id: user.id,
        role: user.role,
        email: user.email,
        display_name: user.display_name,
        profile_picture_url: user?.profile_picture_url,
        bio: user?.bio,
        language_code: user?.language_code,
        created_at: user.created_at,
      },
    });
  } catch (err) {
    console.error(err);
    return res.status(403).json({ error: "Invalid or expired token" });
  }
});

// ============================================
// GET /profile/:id
// Public profile by user ID
// ============================================
profileRouter.get("/:id/:lang", async (req, res) => {
  try {
    const { id, lang } = req.params;
    // const lang = req.headers["accept-language"]?.split(",")[0]?.trim() || "en";

    const { rows } = await pool.query(
      `SELECT
         u.id,
         u.role,
         u.created_at,
         COALESCE(req.display_name, def.display_name) AS display_name,
         COALESCE(req.bio,          def.bio)          AS bio,
         COALESCE(req.language_code, def.language_code) AS language_code,
        COALESCE(req.profile_picture_url, def.profile_picture_url) AS profile_picture_url,
       FROM users u
       LEFT JOIN user_translations req
         ON req.user_id = u.id AND req.language_code = $2
       LEFT JOIN user_translations def
         ON def.user_id = u.id AND def.is_default = TRUE
       WHERE u.id = $1
       LIMIT 1`,
      [Number(id), lang],
    );

    if (!rows[0]) {
      return res.status(404).json({ error: "User not found" });
    }

    const user = rows[0];

    // Public profile — never expose email or sensitive fields
    res.json({
      user: {
        id: user.id,
        role: user.role,
        display_name: user.display_name,
        profile_picture_url: user?.profile_picture_url,
        bio: user?.bio,
        language_code: user.language_code,
        created_at: user.created_at,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: "Failed to fetch profile" });
  }
});

export default profileRouter;

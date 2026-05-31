import express from "express";
import bcrypt from "bcrypt";
import "dotenv/config";
import jwt from "jsonwebtoken";
import { v4 as uuidv4 } from "uuid";

import { validateSignInData, validateSignUpData } from "../utils/validation.js";
import pool from "../config/database.js";
import userAuth from "../middleware/auth.js";
import sendVerificationEmail from "../utils/mailer.js";

const authRouter = express.Router();

// authRouter.post("/signup", async (req, res) => {
//   // Use a transaction — if user_translations insert fails,
//   // we don't want a user row with no display name
//   const client = await pool.connect();
//   try {
//     validateSignUpData(req);

//     const { display_name, email, password, bio, language_code } = req.body;
//     // Check if email already exists
//     const existing = await pool.query("SELECT id FROM users WHERE email = $1", [
//       email,
//     ]);
//     if (existing.rows.length > 0) {
//       return res.status(400).json({ error: "Email already registered" });
//     }

//     const passwordHash = await bcrypt.hash(password, 10);

//     await client.query("BEGIN");
//     // 1. Create user with is_verified = false
//     const userResult = await client.query(
//       "INSERT INTO users ( email, password, is_verified, provider) VALUES ($1,$2,false,$3) RETURNING id",
//       [email, passwordHash, "local"],
//     );
//     const userId = userResult.rows[0].id;

//     // Create verification token
//     const token = uuidv4();
//     await client.query(
//       "INSERT INTO email_verifications (user_id, token) VALUES ($1, $2)",
//       [userId, token],
//     );
//     // 2. Insert into user_translations as default
//     const translationResult = await client.query(
//       `INSERT INTO user_translations (user_id, language_code, is_default, display_name, bio)
//        VALUES ($1, $2, TRUE, $3, $4)
//        RETURNING display_name, bio, language_code`,
//       [userId, language_code, display_name, bio],
//     );
//     const translation = translationResult.rows[0];
//     await client.query("COMMIT");
//     await sendVerificationEmail(email, token);

//     return res.json({ message: "Check your email to verify your account." });
//   } catch (err) {
//     await client.query("ROLLBACK"); // ❌ missing — transaction stays open on error
//     res.status(500).json({ error: "Signup failed" });
//   } finally {
//     client.release();
//   }
// });

authRouter.post("/signup", async (req, res) => {
  const client = await pool.connect();
  try {
    validateSignUpData(req);

    const {
      display_name,
      email,
      password,
      bio,
      language_code,
      policy_version,
    } = req.body;

    // Validate that privacy policy version was sent (ensures frontend checked the box)
    if (!policy_version) {
      return res
        .status(400)
        .json({ error: "You must accept the Privacy Policy to register." });
    }

    // Check if email already exists
    const existing = await pool.query("SELECT id FROM users WHERE email = $1", [
      email,
    ]);
    if (existing.rows.length > 0) {
      return res.status(400).json({ error: "Email already registered" });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    await client.query("BEGIN");

    // 1. Create user with is_verified = false and privacy policy metadata
    // Note: Ensure your 'users' table has columns: policy_version (VARCHAR) and policy_accepted_at (TIMESTAMPTZ)
    const userResult = await client.query(
      `INSERT INTO users (email, password, is_verified, provider, policy_version, policy_accepted_at) 
       VALUES ($1, $2, false, $3, $4, NOW()) 
       RETURNING id`,
      [email, passwordHash, "local", policy_version],
    );
    const userId = userResult.rows[0].id;

    // Create verification token
    const token = uuidv4();
    await client.query(
      "INSERT INTO email_verifications (user_id, token) VALUES ($1, $2)",
      [userId, token],
    );

    // 2. Insert into user_translations as default
    const translationResult = await client.query(
      `INSERT INTO user_translations (user_id, language_code, is_default, display_name, bio)
       VALUES ($1, $2, TRUE, $3, $4)
       RETURNING display_name, bio, language_code`,
      [userId, language_code, display_name, bio],
    );

    await client.query("COMMIT");
    await sendVerificationEmail(email, token);

    return res.json({ message: "Check your email to verify your account." });
  } catch (err) {
    await client.query("ROLLBACK"); // Fixes the dangling transaction bug!
    res.status(500).json({ error: "Signup failed" });
  } finally {
    client.release();
  }
});

// api/auth/verify-email
// authRouter.get("/verify-email", async (req, res) => {
//   const { token } = req.query;
//   const language = "en";
//   try {
//     const result = await pool.query(
//       `SELECT ev.user_id, ev.expires_at, ev.used_at
//        FROM email_verifications ev
//        WHERE ev.token = $1`,
//       [token],
//     );

//     const FRONTEND_URL = process.env.FRONTEND_URL; // http://localhost:3000
//     if (result.rows.length === 0) {
//       return res.redirect(`${FRONTEND_URL}/auth?error=invalid_token`);
//     }

//     const { user_id, expires_at, used_at } = result.rows[0];

//     if (used_at) {
//       return res.redirect(`${FRONTEND_URL}/${language}/auth?error=token_used`);
//     }
//     if (new Date() > new Date(expires_at)) {
//       return res.redirect(
//         `${FRONTEND_URL}/${language}/auth?error=token_expired`,
//       );
//     }

//     // Mark token as used + activate user
//     await pool.query(
//       "UPDATE email_verifications SET used_at = NOW() WHERE token = $1",
//       [token],
//     );
//     await pool.query("UPDATE users SET is_verified = true WHERE id = $1", [
//       user_id,
//     ]);

//     return res.redirect(`${FRONTEND_URL}/${language}/auth?verified=true`);
//   } catch (err) {
//     console.error(err);
//     res.status(500).json({ error: "Verification failed" });
//   }
// });

// api/auth/verify-email
authRouter.post("/verify-email", async (req, res) => {
  const { token } = req.body; // ✅ token from request body, not query param

  if (!token) {
    return res.status(400).json({ error: "Token is required" });
  }

  try {
    const result = await pool.query(
      `SELECT ev.user_id, ev.expires_at, ev.used_at
       FROM email_verifications ev
       WHERE ev.token = $1`,
      [token],
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ error: "invalid_token" });
    }

    const { user_id, expires_at, used_at } = result.rows[0];

    if (used_at) {
      return res.status(400).json({ error: "token_used" });
    }
    if (new Date() > new Date(expires_at)) {
      return res.status(400).json({ error: "token_expired" });
    }

    await pool.query(
      "UPDATE email_verifications SET used_at = NOW() WHERE token = $1",
      [token],
    );
    await pool.query("UPDATE users SET is_verified = true WHERE id = $1", [
      user_id,
    ]);

    return res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "verification_failed" });
  }
});

// /api/auth/google
authRouter.post("/google", async (req, res) => {
  const { code, lang } = req.body;
  const language_code = lang || "en";
  try {
    // 1. Exchange code for tokens
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.ACCESS_TOKEN}`,
      },

      body: JSON.stringify({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: "http://localhost:3000/auth/callback",
        grant_type: "authorization_code",
      }),
    });
    if (!tokenResponse.ok)
      throw new Error("Google OAuth token exchange failed");
    const { access_token } = await tokenResponse.json();

    // 2. Get user info
    const userInfoRes = await fetch(
      "https://www.googleapis.com/oauth2/v1/userinfo?alt=json",
      { headers: { Authorization: `Bearer ${access_token}` } },
    );
    if (!userInfoRes.ok) throw new Error("Failed to fetch Google user info");
    const { id: googleId, email, name } = await userInfoRes.json();

    // 3. Find or create user
    let userResult = await pool.query("SELECT * FROM users WHERE email = $1", [
      email,
    ]);
    let user = userResult.rows[0];

    if (!user) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        const newUserResult = await client.query(
          "INSERT INTO users (email, provider, provider_id) VALUES ($1, $2, $3) RETURNING *",
          [email, "google", googleId],
        );
        console.log("New User Result :-");
        console.log(newUserResult);
        const userId = newUserResult.rows[0].id;

        await client.query(
          `INSERT INTO user_translations (user_id, language_code, is_default, display_name, bio)
           VALUES ($1, $2, TRUE, $3, $4)`,
          [userId, language_code, name, ""],
        );

        await client.query("COMMIT");
        user = newUserResult.rows[0];
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    } else if (user.provider === "local") {
      await pool.query(
        "UPDATE users SET provider = $1, provider_id = $2 WHERE id = $3",
        ["google", googleId, user.id],
      );
    }

    // 4. Issue JWT
    const token = jwt.sign(
      { id: user.id, email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: "7d" },
    );
    res.cookie("token", token, {
      httpOnly: true,
      secure: false, // set true in production with HTTPS
      sameSite: "lax",
      expires: new Date(Date.now() + 7 * 24 * 3600000),
    });

    // Fetch user with translation
    const userResultRefetch = await pool.query(
      `SELECT 
     u.id,
     u.email,
     u.role,
     u.created_at,
     COALESCE(t.display_name, def.display_name) AS display_name,
     COALESCE(t.bio, def.bio) AS bio,
     COALESCE(t.language_code, def.language_code) AS language_code
   FROM users u
   LEFT JOIN user_translations t
     ON t.user_id = u.id AND t.language_code = $2
   LEFT JOIN user_translations def
     ON def.user_id = u.id AND def.is_default = TRUE
   WHERE u.id = $1
   LIMIT 1`,
      [user.id, language_code],
    );

    const data1 = userResultRefetch.rows[0];

    res.json({
      message: "google Login successful",
      user: {
        id: data1.id,
        email: data1.email,
        role: data1.role,
        display_name: data1.display_name,
        bio: data1.bio,
        language_code: data1.language_code,
        created_at: data1.created_at,
      },
    });
  } catch (error) {
    console.error("Google OAuth error:", error.message);
    res.status(500).json({ error: "Authentication failed" });
  }
});

authRouter.post("/login", async (req, res) => {
  try {
    validateSignInData(req);

    const { email, password, language_code } = req.body;

    // Join user_translations to get display_name in the requested language
    // COALESCE falls back to the default translation if the requested locale doesn't exist
    const result = await pool.query(
      `SELECT
          u.id,
          u.email,
          u.password,
          u.role,
          u.created_at,
          u.is_verified,
        COALESCE(req.display_name, def.display_name) AS display_name,
        COALESCE(req.bio,          def.bio)          AS bio,
        COALESCE(req.language_code, def.language_code) AS language_code
        FROM users u
        LEFT JOIN user_translations req
          ON req.user_id = u.id AND req.language_code = $2
        LEFT JOIN user_translations def
          ON def.user_id = u.id AND def.is_default = TRUE
        WHERE u.email = $1
        LIMIT 1`,
      [email, language_code],
    );

    const user = result.rows[0];
    if (!user) throw new Error("Invalid credentials");
    // Inside your /login route, after finding the user:
    if (!user.is_verified) {
      return res.status(403).json({ error: "Please verify your email first." });
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) throw new Error("Invalid credentials");

    const token = jwt.sign(
      { id: user.id, email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: "7d" },
    );

    res.cookie("token", token, {
      httpOnly: true,
      secure: false, // set true in production with HTTPS
      sameSite: "lax",
      expires: new Date(Date.now() + 7 * 24 * 3600000),
    });

    res.json({
      message: "Login successful",
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        display_name: user.display_name,
        bio: user.bio,
        language_code: user.language_code,
        created_at: user.created_at,
      },
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Logout is fine as-is, just cleaned up slightly
authRouter.post("/logout", userAuth, (req, res) => {
  res.cookie("token", "", {
    httpOnly: true,
    expires: new Date(0), // immediately expire — cleaner than Date.now()
  });
  res.json({ message: "Logout successful" });
});

export default authRouter;

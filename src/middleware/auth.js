import jwt from "jsonwebtoken";
import dotenv from "dotenv";

import pool from "../config/database.js";
dotenv.config();

const userAuth = async (req, res, next) => {
  try {
    const { token } = req.cookies;

    if (!token) {
      throw new Error("Token is not valid");
    }

    // Decode JWT — always use id, never email (email may not be in all tokens)
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const { id } = decoded;

    // Pull user + default display_name in one query
    // If you need locale-aware name, read Accept-Language header
    const lang = req.headers["accept-language"]?.split(",")[0]?.trim() || "en";

    const result = await pool.query(
      `SELECT
         u.id,
         u.email,
         u.role,
         u.created_at,
         COALESCE(req.display_name, def.display_name) AS display_name,
         COALESCE(req.bio,          def.bio)          AS bio
       FROM users u
       LEFT JOIN user_translations req
         ON req.user_id = u.id AND req.language_code = $2
       LEFT JOIN user_translations def
         ON def.user_id = u.id AND def.is_default = TRUE
       WHERE u.id = $1
       LIMIT 1`,
      [id, lang],
    );

    const user = result.rows[0];

    if (!user) {
      throw new Error("User not found");
    }

    // Never expose password downstream
    req.user = user;
    next();
  } catch (err) {
    res.status(401).json({ error: err.message });
  }
};

export default userAuth;

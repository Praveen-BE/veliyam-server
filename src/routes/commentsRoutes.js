import express from "express";

import userAuth from "../middleware/auth.js";

const commentsRouter = express.Router();

// Helper: get language from Accept-Language header
const getLang = (req) =>
  req.headers["accept-language"]?.split(",")[0]?.trim() || "en";

// ============================================
// GET /api/comments/:postId
// Fetch all comments for a post with author display_name
// ============================================
commentsRouter.get("/:postId", async (req, res) => {
  const { postId } = req.params;
  const lang = getLang(req);

  try {
    const { rows } = await req.app.locals.pool.query(
      `SELECT
         c.id,
         c.content,
         c.parent_id,
         c.created_at,
         u.id                                           AS user_id,
         COALESCE(req.display_name, def.display_name)  AS user_name
       FROM comments c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN user_translations req
         ON req.user_id = u.id AND req.language_code = $2
       LEFT JOIN user_translations def
         ON def.user_id = u.id AND def.is_default = TRUE
       WHERE c.post_id = $1
       ORDER BY c.created_at ASC`,
      [postId, lang],
    );

    res.json(rows);
  } catch (err) {
    console.error("Error fetching comments:", err);
    res.status(500).json({ error: "Failed to fetch comments" });
  }
});

// ============================================
// POST /api/comments/:postId
// Add a comment — auth required
// ============================================
commentsRouter.post("/:postId", userAuth, async (req, res) => {
  const { postId } = req.params;
  const { content, parent_id = null } = req.body;
  const userId = req.user.id;

  if (!content?.trim()) {
    return res.status(400).json({ error: "Comment content is required" });
  }

  try {
    const { rows } = await req.app.locals.pool.query(
      `INSERT INTO comments (post_id, user_id, parent_id, content)
       VALUES ($1, $2, $3, $4)
       RETURNING id, content, parent_id, created_at`,
      [postId, userId, parent_id, content.trim()],
    );

    res.status(201).json(rows[0]);
  } catch (err) {
    console.error("Error posting comment:", err);
    res.status(500).json({ error: "Failed to post comment" });
  }
});

// ============================================
// DELETE /api/comments/:commentId
// Delete own comment — auth required
// Admins can delete any comment
// ============================================
commentsRouter.delete("/:commentId", userAuth, async (req, res) => {
  const { commentId } = req.params;
  const userId = req.user.id;
  const isAdmin = req.user.role === "admin";

  try {
    // Admins can delete any comment, users can only delete their own
    const { rowCount } = await req.app.locals.pool.query(
      `DELETE FROM comments
       WHERE id = $1 AND ($2 OR user_id = $3)
       RETURNING id`,
      [commentId, isAdmin, userId],
    );

    if (rowCount === 0) {
      return res
        .status(404)
        .json({ error: "Comment not found or unauthorized" });
    }

    res.json({ message: "Comment deleted" });
  } catch (err) {
    console.error("Error deleting comment:", err);
    res.status(500).json({ error: "Failed to delete comment" });
  }
});

export default commentsRouter;

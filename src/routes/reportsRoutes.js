import express from "express";
import userAuth from "../middleware/auth.js";

const reportsRouter = express.Router();

const VALID_REASONS = [
  "spam",
  "harassment",
  "misinformation",
  "inappropriate",
  "copyright",
  "other",
];

// ============================================
// Middleware: admin only
// ============================================
const isAdmin = (req, res, next) => {
  if (req.user.role === "admin") return next();
  res.status(403).json({ error: "Admin access required" });
};

// ============================================
// POST /api/reports
// Submit a report — auth required
// ============================================
reportsRouter.post("/", userAuth, async (req, res) => {
  const { target_type, target_id, reason, details = null } = req.body;
  const reporterId = req.user.id;

  if (!["post", "comment"].includes(target_type)) {
    return res.status(400).json({ error: "Invalid target_type" });
  }

  if (!target_id || !Number.isInteger(Number(target_id))) {
    return res.status(400).json({ error: "Invalid target_id" });
  }

  if (!VALID_REASONS.includes(reason)) {
    return res.status(400).json({
      error: "Invalid reason",
      valid_reasons: VALID_REASONS,
    });
  }

  try {
    // Verify the target actually exists
    const table = target_type === "post" ? "posts" : "comments";
    const { rowCount } = await req.app.locals.pool.query(
      `SELECT id FROM ${table} WHERE id = $1`,
      [Number(target_id)],
    );

    if (rowCount === 0) {
      return res.status(404).json({ error: `${target_type} not found` });
    }

    await req.app.locals.pool.query(
      `INSERT INTO reports (reporter_id, target_type, target_id, reason, details)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        reporterId,
        target_type,
        Number(target_id),
        reason,
        details?.trim() || null,
      ],
    );

    res
      .status(201)
      .json({ message: "Report submitted. Thank you for your feedback." });
  } catch (err) {
    if (err.code === "23505") {
      return res
        .status(409)
        .json({ error: "You have already reported this content." });
    }
    console.error("Report error:", err);
    res.status(500).json({ error: "Failed to submit report" });
  }
});

// ============================================
// GET /api/reports
// List reports — admin only
// Query: ?status=pending&page=1&limit=20&lang=en
// ============================================
reportsRouter.get("/", userAuth, isAdmin, async (req, res) => {
  const { status = "pending", page = 1, limit = 20 } = req.query;
  const lang = req.headers["accept-language"]?.split(",")[0]?.trim() || "en";
  const offset = (Number(page) - 1) * Number(limit);

  if (!["pending", "reviewed", "dismissed"].includes(status)) {
    return res.status(400).json({ error: "Invalid status" });
  }

  try {
    const { rows } = await req.app.locals.pool.query(
      `SELECT
         r.id,
         r.target_type,
         r.target_id,
         r.reason,
         r.details,
         r.status,
         r.created_at,
         u.email                                           AS reporter_email,
         COALESCE(req.display_name, def.display_name)     AS reporter_name
       FROM reports r
       JOIN users u ON u.id = r.reporter_id
       LEFT JOIN user_translations req
         ON req.user_id = u.id AND req.language_code = $2
       LEFT JOIN user_translations def
         ON def.user_id = u.id AND def.is_default = TRUE
       WHERE r.status = $1
       ORDER BY r.created_at DESC
       LIMIT $3 OFFSET $4`,
      [status, lang, Number(limit), offset],
    );

    res.json(rows);
  } catch (err) {
    console.error("List reports error:", err);
    res.status(500).json({ error: "Failed to fetch reports" });
  }
});

// ============================================
// PATCH /api/reports/:id
// Update report status — admin only
// Body: { status: "pending" | "reviewed" | "dismissed" }
// ============================================
reportsRouter.patch("/:id", userAuth, isAdmin, async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  if (!["pending", "reviewed", "dismissed"].includes(status)) {
    return res.status(400).json({ error: "Invalid status" });
  }

  try {
    const { rows, rowCount } = await req.app.locals.pool.query(
      `UPDATE reports SET status = $1 WHERE id = $2
       RETURNING id, status`,
      [status, Number(id)],
    );

    if (rowCount === 0) {
      return res.status(404).json({ error: "Report not found" });
    }

    res.json(rows[0]);
  } catch (err) {
    console.error("Update report error:", err);
    res.status(500).json({ error: "Failed to update report" });
  }
});

export default reportsRouter;

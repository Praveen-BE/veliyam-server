import express from "express";
import userAuth from "../middleware/auth.js";

const myBlogPostRouter = express.Router();

// ============================================
// Helper: get language from request
// ============================================
const getLang = (req) =>
  req.query.lang ||
  req.headers["accept-language"]?.split(",")[0]?.trim() ||
  "en";

// ============================================
// Helper: shared translation JOIN fragment
// Avoids repeating the same 4 LEFT JOINs everywhere
// ============================================
const translationJoins = `
  LEFT JOIN post_translations req
    ON req.post_id = p.id AND req.language_code = :lang
  LEFT JOIN post_translations def
    ON def.post_id = p.id AND def.is_default = TRUE
  LEFT JOIN user_translations au
    ON au.user_id = u.id AND au.language_code = :lang
  LEFT JOIN user_translations ad
    ON ad.user_id = u.id AND ad.is_default = TRUE
`;

// ============================================
// Helper: build translated post shape
// Keeps all route handlers consistent
// ============================================
const buildPost = (
  row,
  { includeContent = false, includeLexical = false } = {},
) => {
  const post = {
    id: row.id,
    slug: row.slug,
    published: row.published,
    language_code: row.language_code,
    title: row.title,
    excerpt: row.excerpt,
    meta_description: row.meta_description,
    meta_keywords: row.meta_keywords,
    cover_image: row.cover_image,
    cover_image_alt_tag: row.cover_image_alt_tag,
    created_at: row.created_at,
    updated_at: row.updated_at,
    author: {
      id: row.author_id,
      display_name: row.author_name,
      email: row.author_email,
    },
    topic: {
      id: row.topic_id,
      slug: row.topic_slug,
      name: row.topic_name,
    },
    categories: row.categories || [],
    avg_rating: row.avg_rating,
    total_ratings: row.total_ratings,
  };

  if (includeContent) post.content = row.content;
  if (includeLexical) post.lexical_json = row.lexical_json;

  return post;
};

myBlogPostRouter.get("/:lang", userAuth, async (req, res) => {
  try {
    const { limit = 10, offset = 0 } = req.query;
    const { lang } = req.params;
    const pool = req.app.locals.pool;
    const userId = req.user.id;

    const { rows } = await pool.query(
      `SELECT
        p.id, p.created_at, p.updated_at, p.author_id,
        u.email AS author_email,
        -- Dashboard fallback: Show requested lang content, otherwise show default
        COALESCE(req.slug,             def.slug)             AS slug,
        COALESCE(req.title,            def.title)            AS title,
        COALESCE(req.cover_image,      def.cover_image)      AS cover_image,
        COALESCE(req.cover_image_alt_tag, def.cover_image_alt_tag) AS cover_image_alt_tag,
        COALESCE(req.excerpt,          def.excerpt)          AS excerpt,
        COALESCE(req.meta_description, def.meta_description) AS meta_description,
        COALESCE(req.meta_keywords,    def.meta_keywords)    AS meta_keywords,
        COALESCE(req.language_code,    def.language_code)    AS language_code,
        COALESCE(req.published,        def.published)        AS published,
        COALESCE(au.display_name,      ad.display_name)      AS author_name,
        COALESCE(
          json_agg(
            DISTINCT jsonb_build_object(
              'id',   c.id,
              'slug', c.slug,
              'name', COALESCE(ct_req.name, ct_def.name)
            )
          ) FILTER (WHERE c.id IS NOT NULL), '[]'
        ) AS categories,
        COUNT(*) OVER()::INT AS total_count
      FROM posts p
      JOIN users u ON u.id = p.author_id
      LEFT JOIN post_translations req
        ON req.post_id = p.id AND req.language_code = $1
      LEFT JOIN post_translations def
        ON def.post_id = p.id AND def.is_default = TRUE
      LEFT JOIN user_translations au
        ON au.user_id = u.id AND au.language_code = $1
      LEFT JOIN user_translations ad
        ON ad.user_id = u.id AND ad.is_default = TRUE
      LEFT JOIN post_categories pc ON pc.post_id = p.id
      LEFT JOIN categories c ON c.id = pc.category_id
      LEFT JOIN category_translations ct_req
        ON ct_req.category_id = c.id AND ct_req.language_code = $1
      LEFT JOIN category_translations ct_def
        ON ct_def.category_id = c.id AND ct_def.is_default = TRUE
      WHERE p.author_id = $2
      GROUP BY
        p.id, p.created_at, p.updated_at, p.author_id, u.email,
        req.slug, req.title, req.excerpt, req.meta_description, req.meta_keywords, req.language_code, req.published, req.cover_image, req.cover_image_alt_tag,
        def.slug, def.title, def.excerpt, def.meta_description, def.meta_keywords, def.language_code, def.published, def.cover_image, def.cover_image_alt_tag,
        au.display_name, ad.display_name
      ORDER BY p.created_at DESC
      LIMIT $3 OFFSET $4`,
      [lang, userId, Number(limit), Number(offset)],
    );
    const totalCount = rows.length > 0 ? rows[0].total_count : 0;

    res.json({
      total: totalCount,
      limit: Number(limit) || 10,
      offset: Number(offset) || 0,
      posts: rows.map((row) => buildPost(row)),
    });
  } catch (err) {
    console.error("Error fetching my blogs:", err);
    res.status(500).json({ error: "Failed to fetch posts" });
  }
});

export default myBlogPostRouter;

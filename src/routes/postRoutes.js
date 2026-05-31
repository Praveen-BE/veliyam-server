import express from "express";

import userAuth from "../middleware/auth.js";
import { batchDeleteFromR2 } from "./imageUploadRoutes.js";
import slugify from "../utils/slugify.js";

const postsRouter = express.Router();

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

postsRouter.get("/get", async (req, res) => {
  try {
    const { limit, offset, lang, search, topic, category, sortOrder, sortBy } =
      req.query;
    const pool = req.app.locals.pool;

    // 1. Initialize base parameters (matching $1, $2, $3, $4)
    const params = [lang, lang, Number(limit) || 10, Number(offset) || 0];
    const conditions = [];

    // 2. Category filter — subquery so all categories still appear in response
    if (category) {
      const slugs = category.split(",").map((s) => s.trim());
      params.push(slugs);
      conditions.push(`p.id IN (
        SELECT pc2.post_id FROM post_categories pc2
        JOIN categories c2 ON c2.id = pc2.category_id
        WHERE c2.slug = ANY($${params.length})
      )`);
    }

    // 3. Topic filter — supports comma-separated values
    if (topic) {
      const slugs = topic.split(",").map((s) => s.trim());
      params.push(slugs);
      conditions.push(`t.slug = ANY($${params.length})`);
    }

    // 4. Search filter — each param gets its own index
    if (search) {
      const pattern = `%${search}%`;
      const base = params.length + 1;
      for (let i = 0; i < 6; i++) params.push(pattern);
      conditions.push(`(
        req.title    ILIKE $${base}
        OR def.title    ILIKE $${base + 1}
        OR req.excerpt  ILIKE $${base + 2}
        OR def.excerpt  ILIKE $${base + 3}
        OR req.content  ILIKE $${base + 4}
        OR def.content  ILIKE $${base + 5}
      )`);
    }

    // 5. Build filter string:
    //    - topic + category join with OR (union/broadens results)
    //    - search joins with AND (narrows results)
    let filters = "";

    const topicCategoryCount = (category ? 1 : 0) + (topic ? 1 : 0);
    const topicCategoryConditions = conditions.slice(0, topicCategoryCount);
    const searchCondition = search ? conditions[conditions.length - 1] : null;

    if (topicCategoryConditions.length > 0) {
      filters += ` AND (${topicCategoryConditions.join(" OR ")})`;
    }
    if (searchCondition) {
      filters += ` AND ${searchCondition}`;
    }

    // 6. Safe dynamic sorting with whitelisting
    const direction = sortOrder?.toUpperCase() === "ASC" ? "ASC" : "DESC";
    let orderColumn = "p.created_at";
    if (sortBy === "toprated") orderColumn = "p.avg_rating";

    // 7. Construct the query
    const query = `
      SELECT
        p.id, p.created_at, p.updated_at, p.author_id, p.avg_rating, p.total_ratings,
        p.topic_id, t.slug AS topic_slug, t.name AS topic_name,
        u.email AS author_email,
        CASE WHEN req.published = TRUE THEN req.slug ELSE def.slug END AS slug,
        CASE WHEN req.published = TRUE THEN req.title ELSE def.title END AS title,
        CASE WHEN req.published = TRUE THEN req.excerpt ELSE def.excerpt END AS excerpt,
        CASE WHEN req.published = TRUE THEN req.language_code ELSE def.language_code END AS language_code,
        CASE WHEN req.published = TRUE THEN req.cover_image ELSE def.cover_image END AS cover_image,
        COALESCE(au.display_name, ad.display_name) AS author_name,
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
      LEFT JOIN post_translations req ON req.post_id = p.id AND req.language_code = $1
      LEFT JOIN post_translations def ON def.post_id = p.id AND def.is_default = TRUE
      LEFT JOIN user_translations au ON au.user_id = u.id AND au.language_code = $1
      LEFT JOIN user_translations ad ON ad.user_id = u.id AND ad.is_default = TRUE
      LEFT JOIN post_categories pc ON pc.post_id = p.id
      LEFT JOIN categories c ON c.id = pc.category_id
      LEFT JOIN category_translations ct_req ON ct_req.category_id = c.id AND ct_req.language_code = $2
      LEFT JOIN category_translations ct_def ON ct_def.category_id = c.id AND ct_def.is_default = TRUE
      LEFT JOIN topics t ON t.id = p.topic_id
      WHERE (req.published = TRUE OR def.published = TRUE)
      ${filters}
      GROUP BY
        p.id, p.created_at, p.topic_id, p.updated_at, p.author_id, p.avg_rating, p.total_ratings, u.email,
        req.published, req.slug, req.title, req.excerpt, req.language_code, req.cover_image,
        def.published, def.slug, def.title, def.excerpt, def.language_code, def.cover_image,
        au.display_name, ad.display_name, t.slug, t.name
      ORDER BY ${orderColumn} ${direction}
      LIMIT $3 OFFSET $4;
    `;

    const { rows } = await pool.query(query, params);
    const totalCount = rows.length > 0 ? rows[0].total_count : 0;

    res.json({
      total: totalCount,
      limit: Number(limit) || 10,
      offset: Number(offset) || 0,
      posts: rows.map((row) => buildPost(row)),
    });
  } catch (err) {
    console.error("Error fetching posts:", err);
    res.status(500).json({ error: "Failed to fetch posts" });
  }
});

// ============================================
// GET /posts/:id
// Single post by ID (kept for internal/admin use)
// ============================================
postsRouter.get("/:id/:lang", async (req, res) => {
  try {
    const { id, lang } = req.params;
    const pool = req.app.locals.pool;

    const query = `
      SELECT
        p.id, p.created_at, p.updated_at, p.author_id,  
        p.topic_id, p.avg_rating, p.total_ratings,
        t.slug AS topic_slug,
        t.name AS topic_name,
        u.email AS author_email,
        COALESCE(req.slug,             def.slug)             AS slug,
        COALESCE(req.title,            def.title)            AS title,
        COALESCE(req.cover_image,      def.cover_image)      AS cover_image,
        COALESCE(req.cover_image_alt_tag, def.cover_image_alt_tag) AS cover_image_alt_tag,
        COALESCE(req.excerpt,          def.excerpt)          AS excerpt,
        COALESCE(req.meta_description, def.meta_description) AS meta_description,
        COALESCE(req.meta_keywords,    def.meta_keywords)    AS meta_keywords,
        COALESCE(req.lexical_json,     def.lexical_json)     AS lexical_json,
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
        -- FIXED: Added the logic for available_languages
        ARRAY_AGG(DISTINCT all_t.language_code)
          FILTER (WHERE all_t.language_code IS NOT NULL)
          AS available_languages
      FROM posts p
      JOIN users u ON u.id = p.author_id
      LEFT JOIN post_translations req
        ON req.post_id = p.id AND req.language_code = $1
      LEFT JOIN post_translations def
        ON def.post_id = p.id AND def.is_default = TRUE
      -- FIXED: Added this missing join
      LEFT JOIN post_translations all_t 
        ON all_t.post_id = p.id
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
      LEFT JOIN topics t ON t.id = p.topic_id

      WHERE p.id = $2
      GROUP BY
        p.id, p.created_at, p.updated_at, p.author_id, p.topic_id, 
        p.avg_rating, p.total_ratings, u.email,
        req.slug, req.title, req.cover_image, req.cover_image_alt_tag,
        req.excerpt, req.meta_description, req.meta_keywords,
        req.lexical_json, req.language_code, req.published,
        def.slug, def.title, def.cover_image, def.cover_image_alt_tag,
        def.excerpt, def.meta_description, def.meta_keywords,
        def.lexical_json, def.language_code, def.published,
        au.display_name, ad.display_name, t.slug, t.name`;

    // $1 = lang, $2 = id
    const { rows } = await pool.query(query, [lang, id]);

    if (rows.length === 0) {
      return res.status(404).json({ error: "Post not found" });
    }

    const row = rows[0];
    res.json({
      id: row.id,
      slug: row.slug,
      published: row.published,
      language_code: row.language_code,
      available_languages: row.available_languages || [],
      title: row.title,
      lexical_json: row.lexical_json,
      excerpt: row.excerpt,
      meta_description: row.meta_description,
      meta_keywords: row.meta_keywords,
      cover_image: row.cover_image,
      cover_image_alt_tag: row.cover_image_alt_tag,
      created_at: row.created_at,
      updated_at: row.updated_at,
      author: {
        id: row.author_id,
        name: row.author_name,
        email: row.author_email,
      },
      categories: row.categories,
      topic: {
        id: row.topic_id,
        slug: row.topic_slug,
        name: row.topic_name,
      },
      avg_rating: row.avg_rating,
      total_ratings: row.total_ratings,
    });
  } catch (err) {
    console.error("Error fetching post:", err);
    res.status(500).json({ error: "Failed to fetch post" });
  }
});

// ============================================
// POST /posts/create
// Create a new post shell + default translation
// Body: { title, language_code?, published? }
// Full content is saved later via editor routes
// ============================================
postsRouter.post("/create", userAuth, async (req, res) => {
  const client = await req.app.locals.pool.connect();
  try {
    const { id: authorId } = req.user;
    // Default language_code to 'en' if not provided
    const { title, language_code, published = false } = req.body;

    const slug = slugify(title);

    if (!slug || !title) {
      return res.status(400).json({ error: "slug and title are required" });
    }

    await client.query("BEGIN");

    // 1. Create the post shell (Removed slug and published from here)
    const { rows: postRows } = await client.query(
      `INSERT INTO posts (author_id)
       VALUES ($1)
       RETURNING id, created_at`,
      [authorId],
    );
    const post = postRows[0];

    // 2. Create the default translation including the slug and published status
    const { rows: transRows } = await client.query(
      `INSERT INTO post_translations
         (post_id, language_code, is_default, title, slug, published)
       VALUES ($1, $2, TRUE, $3, $4, $5)
       RETURNING language_code, title, slug, published`,
      [post.id, language_code, title, slug, published],
    );

    const translation = transRows[0];

    await client.query("COMMIT");

    res.status(201).json({
      id: post.id,
      // slug: translation.slug,
      // published: translation.published,
      // created_at: post.created_at,
      // language_code: translation.language_code,
      // title: translation.title,
    });
  } catch (err) {
    await client.query("ROLLBACK");

    // Check for unique constraint violation (slug must be unique in post_translations)
    if (err.code === "23505") {
      return res
        .status(409)
        .json({ error: "A post with this slug already exists" });
    }

    console.error("Error creating post:", err);
    res.status(500).json({ error: "Failed to create post" });
  } finally {
    client.release();
  }
});

// ============================================
// DELETE /posts/:id
// Delete post + all translations + R2 images
// Author or admin only
// ============================================
postsRouter.delete("/:id", userAuth, async (req, res) => {
  const client = await req.app.locals.pool.connect();
  try {
    const { id } = req.params;
    const userId = req.user.id;
    const isAdmin = req.user.role === "admin";

    // 1. Verify ownership
    const { rows: postRows } = await client.query(
      "SELECT author_id FROM posts WHERE id = $1",
      [id],
    );

    if (postRows.length === 0) {
      return res.status(404).json({ error: "Post not found" });
    }

    if (!isAdmin && postRows[0].author_id !== userId) {
      return res
        .status(403)
        .json({ error: "Not authorized to delete this post" });
    }

    // 2. Collect all R2 image keys BEFORE deleting the database row
    // Since images are linked to post_id, CASCADE will wipe these rows.
    // We need the cloudflare_id strings to clean up your storage bucket.
    const { rows: imageRows } = await client.query(
      "SELECT cloudflare_id FROM images WHERE post_id = $1",
      [id],
    );

    // 3. Delete the post shell
    // This will trigger the ON DELETE CASCADE for:
    // - post_translations (All languages)
    // - post_categories
    // - images (DB rows only)
    await client.query("DELETE FROM posts WHERE id = $1", [id]);

    // 4. Cleanup Cloudflare R2
    if (imageRows.length > 0) {
      try {
        const keysToDelete = imageRows.map((r) => r.cloudflare_id);
        await batchDeleteFromR2(keysToDelete);
      } catch (r2Error) {
        // We log the error but don't fail the request because the DB delete already succeeded
        console.error("Post deleted but R2 cleanup failed:", r2Error);
      }
    }

    res.json({
      success: true,
      message: `Post and all translations deleted along with ${imageRows.length} image(s)`,
    });
  } catch (err) {
    console.error("Error deleting post:", err);
    res.status(500).json({ error: "Failed to delete post" });
  } finally {
    client.release();
  }
});

// ============================================
// DELETE /posts/:id/translation/:lang
// Delete post in One translations by lang + R2 images
// Author or admin only
// ============================================
postsRouter.delete("/:id/translation/:lang", userAuth, async (req, res) => {
  const client = await req.app.locals.pool.connect();
  try {
    const { id, lang } = req.params;
    const userId = req.user.id;
    const isAdmin = req.user.role === "admin";

    await client.query("BEGIN");

    // 1. Verify ownership of the parent post
    const { rows: postRows } = await client.query(
      "SELECT author_id FROM posts WHERE id = $1",
      [id],
    );

    if (postRows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Post not found" });
    }

    if (!isAdmin && postRows[0].author_id !== userId) {
      await client.query("ROLLBACK");
      return res.status(403).json({ error: "Not authorized" });
    }

    // 2. Check if this is the default translation
    const { rows: transRows } = await client.query(
      "SELECT is_default FROM post_translations WHERE post_id = $1 AND language_code = $2",
      [id, lang],
    );

    if (transRows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Translation not found" });
    }

    if (transRows[0].is_default) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        error:
          "Cannot delete the default translation. Delete the entire post instead or set another language as default first.",
      });
    }

    // 3. Delete the specific translation
    await client.query(
      "DELETE FROM post_translations WHERE post_id = $1 AND language_code = $2",
      [id, lang],
    );

    await client.query("COMMIT");

    res.json({
      success: true,
      message: `Translation for '${lang}' has been deleted.`,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error deleting translation:", err);
    res.status(500).json({ error: "Failed to delete translation" });
  } finally {
    client.release();
  }
});

export default postsRouter;

import express from "express";

import slugify from "../utils/slugify.js";
import userAuth from "../middleware/auth.js";

const editorRouter = express.Router();

// ============================================
// Helper: get language from request
// ============================================
const getLang = (req) =>
  req.body.language_code ||
  req.headers["accept-language"]?.split(",")[0]?.trim() ||
  "en";

// ============================================
// Middleware: only admin or creator can edit
// ============================================
const isAdminOrCreator = (req, res, next) => {
  const { role } = req.user;
  if (role === "admin" || role === "creator") return next();
  res.status(403).json({ error: "Access denied. Insufficient permissions." });
};

// ============================================
// Helper: verify post exists and user is author
// Admins can edit any post
// ============================================
const verifyPostOwnership = async (client, postId, userId, userRole) => {
  const { rows } = await client.query(
    "SELECT id, author_id FROM posts WHERE id = $1",
    [postId],
  );

  if (rows.length === 0) return { error: "Post not found", status: 404 };

  if (userRole !== "admin" && rows[0].author_id !== userId) {
    return { error: "You are not authorized to update this post", status: 403 };
  }

  return { post: rows[0] };
};

// ============================================
// POST /editor/postsave
// Save raw Lexical JSON + plain content + link topic_id
// ============================================
editorRouter.post("/postsave", userAuth, isAdminOrCreator, async (req, res) => {
  const client = await req.app.locals.pool.connect();
  try {
    const {
      id,
      title,
      slug_word,
      lexical_json,
      content,
      language_code,
      topic_id,
    } = req.body;
    const lang = language_code || getLang(req);
    const userId = req.user.id;
    const userRole = req.user.role;

    const slug = slugify(slug_word);

    // 1. Verify user has permission to edit this post
    const ownership = await verifyPostOwnership(client, id, userId, userRole);
    if (ownership.error) {
      return res.status(ownership.status).json({ error: ownership.error });
    }

    await client.query("BEGIN");

    // 2. Upsert post_translations
    await client.query(
      `INSERT INTO post_translations (
      post_id, language_code, is_default, title, slug, lexical_json, content
    )
    VALUES ($1, $2, FALSE, $3, $4, $5, $6)
    ON CONFLICT (post_id, language_code) 
    DO UPDATE SET
      title        = EXCLUDED.title,
      slug         = EXCLUDED.slug,
      lexical_json = EXCLUDED.lexical_json,
      content      = EXCLUDED.content,
      updated_at   = NOW()`,
      [id, lang, title, slug, lexical_json, content],
    );

    // 3. Update topic_id directly in posts if provided
    if (topic_id) {
      await client.query(
        `UPDATE posts
     SET topic_id = $2,
         updated_at = NOW()
     WHERE id = $1`,
        [id, topic_id],
      );
    }

    await client.query("COMMIT");

    res.status(200).json({
      message: "Content, Lexical JSON, and topic link saved successfully",
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error saving post:", err);
    res.status(500).json({ error: "Failed to save editor data" });
  } finally {
    client.release();
  }
});

// ============================================
// POST /editor/seosave
// Save excerpt, meta fields, categories for a language
// Body: { id, excerpt, meta_description, meta_keywords, categories, language_code? }
// ============================================
editorRouter.post("/seosave", userAuth, isAdminOrCreator, async (req, res) => {
  const client = await req.app.locals.pool.connect();
  try {
    const {
      id,
      excerpt,
      meta_description,
      meta_keywords,
      categories,
      language_code,
    } = req.body;

    const lang = language_code || getLang(req);
    const userId = req.user.id;
    const userRole = req.user.role;

    // 1. Verify the post exists and the user has permission
    const ownership = await verifyPostOwnership(client, id, userId, userRole);
    if (ownership.error) {
      return res.status(ownership.status).json({ error: ownership.error });
    }

    await client.query("BEGIN");

    // 2. Update the translation for the specific language
    // We use COALESCE(title, '') to ensure we don't wipe out an existing title if this language record already exists

    await client.query(
      `UPDATE post_translations 
   SET excerpt = $3, 
       meta_description = $4, 
       meta_keywords = $5, 
       updated_at = NOW()
   WHERE post_id = $1 AND language_code = $2`,
      [id, lang, excerpt, meta_description, meta_keywords],
    );

    // 3. Update Categories
    // Since categories are usually post-wide (shared across all languages),
    // we clear existing ones and re-add.
    await client.query("DELETE FROM post_categories WHERE post_id = $1", [id]);

    if (Array.isArray(categories) && categories.length > 0) {
      // Optimized multi-row insert for categories
      const values = categories.map((_, i) => `($1, $${i + 2})`).join(",");
      const query = `INSERT INTO post_categories (post_id, category_id) VALUES ${values}`;
      await client.query(query, [id, ...categories]);
    }

    await client.query("COMMIT");

    res.json({
      success: true,
      message: "SEO and categories updated successfully",
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error updating SEO content:", err);
    res.status(500).json({ error: "Internal Server Error" });
  } finally {
    client.release();
  }
});

// ============================================
// GET /editor/edit/:id/:lang
// Fetch a post with its translation for editing
// Includes categories + topics + gallery
// ============================================
editorRouter.get(
  "/edit/:id/:lang",
  userAuth,
  isAdminOrCreator,
  async (req, res) => {
    try {
      const { id, lang } = req.params;
      const pool = req.app.locals.pool;

      const { rows } = await pool.query(
        `SELECT
            p.id,
            p.author_id,
            p.topic_id, -- Single ID directly from posts table
            t.slug AS topic_slug,   -- Get the slug for SEO URLs
            t.name AS topic_name,   -- Get the name for the UI
            p.created_at,
            p.updated_at,

            -- Translation specific fields
            COALESCE(req.slug,             def.slug)             AS slug,
            COALESCE(req.title,            def.title)            AS title,
            COALESCE(req.excerpt,          def.excerpt)          AS excerpt,
            COALESCE(req.cover_image,      def.cover_image)      AS cover_image,
            COALESCE(req.meta_description, def.meta_description) AS meta_description,
            COALESCE(req.meta_keywords,    def.meta_keywords)    AS meta_keywords,
            COALESCE(req.lexical_json,     def.lexical_json)     AS lexical_json,
            COALESCE(req.language_code,    def.language_code)    AS language_code,
            COALESCE(req.published,        def.published)        AS published,
            COALESCE(req.cover_image,      def.cover_image)      AS cover_image,
            COALESCE(req.cover_image_alt_tag,  def.cover_image_alt_tag)  AS cover_image_alt_tag,

            -- Author data
            COALESCE(au.display_name, ad.display_name) AS author_name,
            u.email                                    AS author_email,

            -- Category IDs (Many-to-Many remains)
            COALESCE(
              json_agg(DISTINCT pc.category_id)
              FILTER (WHERE pc.category_id IS NOT NULL),
              '[]'
            ) AS categories,

            -- Available translation locales
            ARRAY_AGG(DISTINCT all_t.language_code)
              FILTER (WHERE all_t.language_code IS NOT NULL)
              AS available_languages,

            -- Image Gallery
            COALESCE(
              json_agg(
                DISTINCT jsonb_build_object(
                  'id', img.id,
                  'url', img.url,
                  'cloudflare_id', img.cloudflare_id,
                  'created_at', img.created_at
                )
              ) FILTER (WHERE img.id IS NOT NULL),
              '[]'
            ) AS gallery

          FROM posts p

          -- Translations
          LEFT JOIN post_translations req
            ON req.post_id = p.id AND req.language_code = $2
          LEFT JOIN post_translations def
            ON def.post_id = p.id AND def.is_default = TRUE
          LEFT JOIN post_translations all_t 
            ON all_t.post_id = p.id

          -- Author
          JOIN users u ON u.id = p.author_id
          LEFT JOIN user_translations au
            ON au.user_id = u.id AND au.language_code = $2
          LEFT JOIN user_translations ad
            ON ad.user_id = u.id AND ad.is_default = TRUE

          -- Categories & Images
          LEFT JOIN post_categories pc ON pc.post_id = p.id
          LEFT JOIN images img ON img.post_id = p.id

          -- Join topics table directly
          LEFT JOIN topics t ON t.id = p.topic_id

          WHERE p.id = $1
          GROUP BY
            p.id, p.author_id, p.topic_id, p.created_at, p.updated_at,
            req.slug, req.title, req.excerpt, req.cover_image, req.meta_description, 
            req.meta_keywords, req.lexical_json, req.language_code, req.published, 
            req.cover_image, req.cover_image_alt_tag,
            def.slug, def.title, def.excerpt, def.cover_image, def.meta_description, 
            def.meta_keywords, def.lexical_json, def.language_code, def.published, 
            def.cover_image, def.cover_image_alt_tag,
            au.display_name, ad.display_name, u.email, t.slug, t.name`,
        [id, lang],
      );

      if (rows.length === 0) {
        return res.status(404).json({ error: "Post not found" });
      }

      const row = rows[0];
      // console.log(row.topic_id);
      res.json({
        id: row.id,
        slug: row.slug,
        published: row.published,
        language_code: row.language_code,
        available_languages: row.available_languages || [],
        title: row.title,
        cover_image: row.cover_image,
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
        gallery: row.gallery,
      });
    } catch (err) {
      console.error("Error fetching post for edit:", err);
      res.status(500).json({ error: "Failed to fetch post" });
    }
  },
);

// ============================================
// PATCH /editor/publish/:id
// Toggle published state — author or admin only
// Body: { published: true/false }
// ============================================
editorRouter.patch("/publish", userAuth, isAdminOrCreator, async (req, res) => {
  try {
    const { id, lang, isPublish } = req.body;
    const userId = req.user.id;
    const isAdmin = req.user.role === "admin";
    const pool = req.app.locals.pool;

    const language_code = lang;
    const published = isPublish === true || isPublish === "true";

    if (typeof published !== "boolean") {
      return res.status(400).json({ error: "published must be a boolean" });
    }

    // 1. Verify ownership of the parent post
    const { rows: postRows } = await pool.query(
      "SELECT author_id FROM posts WHERE id = $1",
      [id],
    );

    if (postRows.length === 0) {
      return res.status(404).json({ error: "Post not found" });
    }

    if (!isAdmin && postRows[0].author_id !== userId) {
      return res.status(403).json({ error: "Not authorized" });
    }

    // 2. Update the translation status
    // If language_code is provided, update that specific one.
    // Otherwise, update the default translation.
    let updateQuery;
    let queryParams;

    if (language_code) {
      updateQuery = `
        UPDATE post_translations 
        SET published = $1, updated_at = NOW()
        WHERE post_id = $2 AND language_code = $3
        RETURNING post_id, language_code, slug, published, updated_at`;
      queryParams = [published, id, language_code];
    } else {
      updateQuery = `
        UPDATE post_translations 
        SET published = $1, updated_at = NOW()
        WHERE post_id = $2 AND is_default = TRUE
        RETURNING post_id, language_code, slug, published, updated_at`;
      queryParams = [published, id];
    }

    const { rows } = await pool.query(updateQuery, queryParams);

    if (rows.length === 0) {
      return res.status(404).json({
        error: language_code
          ? `Translation for '${language_code}' not found.`
          : "Default translation not found.",
      });
    }

    res.json(rows[0]);
  } catch (err) {
    console.error("Error toggling publish:", err);
    res.status(500).json({ error: "Failed to update post status" });
  }
});

export default editorRouter;

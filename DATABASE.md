## This is new Schema for multi language

<details>
<summary> This is full new Postgres script for multilanguage web data storage
</summary>

```bash

-- ============================================
-- Users
-- ============================================
CREATE TABLE users (
  id         SERIAL PRIMARY KEY,
  email      VARCHAR(255) UNIQUE NOT NULL,
  password   VARCHAR(255) NOT NULL,
  role       VARCHAR(20) NOT NULL DEFAULT 'reader'
               CHECK (role IN ('admin', 'creator', 'reader')),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE user_translations (
  id            SERIAL PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  language_code VARCHAR(10) NOT NULL,
  is_default    BOOLEAN NOT NULL DEFAULT FALSE,
  display_name  VARCHAR(255) NOT NULL,
  bio           TEXT,
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

  UNIQUE (user_id, language_code)
);

CREATE INDEX idx_user_translations_user_lang ON user_translations(user_id, language_code);
CREATE UNIQUE INDEX idx_user_one_default ON user_translations(user_id) WHERE is_default = TRUE;


-- ============================================
-- Posts
-- ============================================
CREATE TABLE posts (
  id         SERIAL PRIMARY KEY,
  slug       VARCHAR(255) UNIQUE NOT NULL,
  author_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  published  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_posts_slug      ON posts(slug);
CREATE INDEX idx_posts_published ON posts(published);
CREATE INDEX idx_posts_author    ON posts(author_id);
CREATE INDEX idx_posts_created   ON posts(created_at DESC);

CREATE TABLE post_translations (
  id               SERIAL PRIMARY KEY,
  post_id          INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  language_code    VARCHAR(10) NOT NULL,
  is_default       BOOLEAN NOT NULL DEFAULT FALSE,
  title            VARCHAR(500) NOT NULL,
  excerpt          TEXT,
  meta_description TEXT,
  meta_keywords    VARCHAR(500),
  lexical_json     JSONB,
  content          TEXT,
  created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

  UNIQUE (post_id, language_code)
);

CREATE INDEX idx_post_translations_post_lang ON post_translations(post_id, language_code);
CREATE UNIQUE INDEX idx_post_one_default ON post_translations(post_id) WHERE is_default = TRUE;

-- ============================================
-- Categories
-- ============================================
CREATE TABLE categories (
  id         SERIAL PRIMARY KEY,
  slug       VARCHAR(255) UNIQUE NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_categories_slug ON categories(slug);

CREATE TABLE category_translations (
  id            SERIAL PRIMARY KEY,
  category_id   INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  language_code VARCHAR(10) NOT NULL,
  is_default    BOOLEAN NOT NULL DEFAULT FALSE,
  name          VARCHAR(255) NOT NULL,
  description   TEXT,
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

  UNIQUE (category_id, language_code)
);

CREATE INDEX idx_category_translations_cat_lang ON category_translations(category_id, language_code);
CREATE UNIQUE INDEX idx_category_one_default ON category_translations(category_id) WHERE is_default = TRUE;


-- ============================================
-- Post-Category junction
-- ============================================
CREATE TABLE post_categories (
  post_id     INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, category_id)
);


-- ============================================
-- Images
-- ============================================
CREATE TABLE images (
  id            SERIAL PRIMARY KEY,
  cloudflare_id TEXT NOT NULL UNIQUE,
  post_id       INTEGER REFERENCES posts(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url           TEXT NOT NULL,
  created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);


-- ============================================
-- Comments
-- ============================================
CREATE TABLE comments (
  id         SERIAL PRIMARY KEY,
  post_id    INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id  INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  content    TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_comments_post   ON comments(post_id);
CREATE INDEX idx_comments_user   ON comments(user_id);
CREATE INDEX idx_comments_parent ON comments(parent_id);


-- ============================================
-- Reports
-- ============================================
CREATE TABLE reports (
  id          SERIAL PRIMARY KEY,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type VARCHAR(20) NOT NULL CHECK (target_type IN ('post', 'comment')),
  target_id   INTEGER NOT NULL,
  reason      VARCHAR(100) NOT NULL,
  details     TEXT,
  status      VARCHAR(20) NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'reviewed', 'dismissed')),
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

  UNIQUE (reporter_id, target_type, target_id)
);

CREATE INDEX idx_reports_target   ON reports(target_type, target_id);
CREATE INDEX idx_reports_status   ON reports(status);
CREATE INDEX idx_reports_reporter ON reports(reporter_id);


-- ============================================
-- Seed Data
-- ============================================

INSERT INTO users (email, password, role) VALUES
  ('john@example.com', '$2b$10$abcdefghijklmnopqrstuvwxyz123456', 'admin'),
  ('jane@example.com', '$2b$10$abcdefghijklmnopqrstuvwxyz123456', 'creator'),
  ('bob@example.com',  '$2b$10$abcdefghijklmnopqrstuvwxyz123456', 'reader');

INSERT INTO user_translations (user_id, language_code, is_default, display_name, bio)
SELECT id, 'en', TRUE, 'John Doe', 'Full-stack developer and tech enthusiast'
FROM users WHERE email = 'john@example.com';

INSERT INTO user_translations (user_id, language_code, is_default, display_name, bio)
SELECT id, 'ta', FALSE, 'ஜான் டோ', 'முழு-ஸ்டாக் டெவலப்பர்'
FROM users WHERE email = 'john@example.com';

INSERT INTO user_translations (user_id, language_code, is_default, display_name, bio)
SELECT id, 'en', TRUE, 'Jane Smith', 'Frontend specialist with a passion for React'
FROM users WHERE email = 'jane@example.com';

INSERT INTO user_translations (user_id, language_code, is_default, display_name, bio)
SELECT id, 'en', TRUE, 'Bob Johnson', 'Backend engineer and database expert'
FROM users WHERE email = 'bob@example.com';

-- Categories
INSERT INTO categories (slug) VALUES
  ('technology'),
  ('web-development'),
  ('javascript'),
  ('database'),
  ('react'),
  ('nodejs');

INSERT INTO category_translations (category_id, language_code, is_default, name, description)
SELECT id, 'en', TRUE, 'Technology', 'Articles about the latest in tech'
FROM categories WHERE slug = 'technology';

INSERT INTO category_translations (category_id, language_code, is_default, name, description)
SELECT id, 'en', TRUE, 'Web Development', 'Web development tutorials and tips'
FROM categories WHERE slug = 'web-development';

INSERT INTO category_translations (category_id, language_code, is_default, name, description)
SELECT id, 'en', TRUE, 'JavaScript', 'Everything JavaScript related'
FROM categories WHERE slug = 'javascript';

INSERT INTO category_translations (category_id, language_code, is_default, name, description)
SELECT id, 'en', TRUE, 'Database', 'Database design and optimization'
FROM categories WHERE slug = 'database';

INSERT INTO category_translations (category_id, language_code, is_default, name, description)
SELECT id, 'en', TRUE, 'React', 'React tutorials and best practices'
FROM categories WHERE slug = 'react';

INSERT INTO category_translations (category_id, language_code, is_default, name, description)
SELECT id, 'en', TRUE, 'Node.js', 'Backend development with Node.js'
FROM categories WHERE slug = 'nodejs';

-- Posts
INSERT INTO posts (slug, author_id, published)
SELECT 'getting-started-nodejs-postgresql', id, TRUE
FROM users WHERE email = 'john@example.com';

INSERT INTO posts (slug, author_id, published)
SELECT 'react-hooks-2024', id, TRUE
FROM users WHERE email = 'jane@example.com';

INSERT INTO posts (slug, author_id, published)
SELECT 'restful-api-design-guide', id, TRUE
FROM users WHERE email = 'bob@example.com';

INSERT INTO posts (slug, author_id, published)
SELECT 'postgresql-optimization', id, FALSE
FROM users WHERE email = 'john@example.com';

-- Post translations
INSERT INTO post_translations (post_id, language_code, is_default, title, excerpt, meta_description, meta_keywords)
SELECT id, 'en', TRUE,
  'Getting Started with Node.js and PostgreSQL',
  'Learn how to build powerful web applications by combining Node.js with PostgreSQL.',
  'Complete guide to integrating Node.js with PostgreSQL.',
  'nodejs, postgresql, database, backend'
FROM posts WHERE slug = 'getting-started-nodejs-postgresql';

INSERT INTO post_translations (post_id, language_code, is_default, title, excerpt, meta_description, meta_keywords)
SELECT id, 'en', TRUE,
  '10 React Hooks You Should Know in 2024',
  'Discover 10 essential React Hooks that will level up your development skills.',
  'Master these 10 React Hooks to write better functional components.',
  'react, hooks, javascript, frontend'
FROM posts WHERE slug = 'react-hooks-2024';

INSERT INTO post_translations (post_id, language_code, is_default, title, excerpt, meta_description, meta_keywords)
SELECT id, 'en', TRUE,
  'The Ultimate Guide to RESTful API Design',
  'Master RESTful API design with this comprehensive guide.',
  'Learn RESTful API design best practices.',
  'rest api, api design, http methods'
FROM posts WHERE slug = 'restful-api-design-guide';

INSERT INTO post_translations (post_id, language_code, is_default, title, excerpt, meta_description, meta_keywords)
SELECT id, 'en', TRUE,
  'Database Optimization Techniques for PostgreSQL',
  'Learn advanced PostgreSQL optimization techniques.',
  'PostgreSQL optimization guide covering indexing and performance tuning.',
  'postgresql, database optimization, indexing'
FROM posts WHERE slug = 'postgresql-optimization';

-- Post-category links
INSERT INTO post_categories (post_id, category_id)
SELECT p.id, c.id FROM posts p, categories c
WHERE p.slug = 'getting-started-nodejs-postgresql'
  AND c.slug IN ('nodejs', 'database', 'web-development');

INSERT INTO post_categories (post_id, category_id)
SELECT p.id, c.id FROM posts p, categories c
WHERE p.slug = 'react-hooks-2024'
  AND c.slug IN ('react', 'javascript', 'web-development');

INSERT INTO post_categories (post_id, category_id)
SELECT p.id, c.id FROM posts p, categories c
WHERE p.slug = 'restful-api-design-guide'
  AND c.slug IN ('web-development', 'nodejs');

```

</details>

<details>
<summary> i alter the post and post_translations table for move the slug into post_translations and remove slug column in post table
</summary>

Add the column as nullable first

```bash

ALTER TABLE post_translations
ADD COLUMN slug VARCHAR(255);

```

Populate it from posts.slug

```bash

UPDATE post_translations pt
SET slug = p.slug
FROM posts p
WHERE pt.post_id = p.id
  AND pt.is_default = TRUE;

```

Enforce NOT NULL after data is filled

```bash

ALTER TABLE post_translations
ALTER COLUMN slug SET NOT NULL;

```

Add uniqueness constraint

```bash

ALTER TABLE post_translations
ADD CONSTRAINT uq_post_translations_slug UNIQUE (post_id, slug);

```

If you want slugs globally unique across all translations, use:

```bash

CREATE UNIQUE INDEX uq_slug_global ON post_translations(slug);

```

Drop slug from posts

```bash

ALTER TABLE posts DROP COLUMN slug;
DROP INDEX IF EXISTS idx_posts_slug;

```

</details>

<details>
<summary> i alter the post and post_translations table for move the published into post_translations and remove published column in post table
</summary>

1. Add the Column to Translations

```bash

ALTER TABLE post_translations
ADD COLUMN published BOOLEAN NOT NULL DEFAULT FALSE;

```

2. Sync the Data

```bash

UPDATE post_translations pt
SET published = p.published
FROM posts p
WHERE pt.post_id = p.id;

```

3. Clean up the Posts Table

```bash

-- Remove the column from the parent table
ALTER TABLE posts DROP COLUMN published;

-- The index is automatically dropped when the column is dropped in most DBs,
-- but we'll be explicit for safety.
DROP INDEX IF EXISTS idx_posts_published;

```

4. Optimize the New Table

```bash
CREATE INDEX idx_post_translations_lang_published
ON post_translations(language_code, published);
```

</details>

<details>
<summary> Topic Categories
</summary>

```bash

-- ============================================
-- Topics (broad themes with slug for URLs)
-- ============================================
CREATE TABLE topics (
  id          SERIAL PRIMARY KEY,
  slug        VARCHAR(255) UNIQUE NOT NULL, -- directly usable in URLs
  name        VARCHAR(255) NOT NULL,        -- display name
  description TEXT,
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_topics_slug ON topics(slug);

-- ============================================
-- Post ↔ Topic relationship
-- ============================================
CREATE TABLE post_topics (
  post_id   INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  topic_id  INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, topic_id)
);

-- 1. Add the topic_id column to your existing posts table
ALTER TABLE posts
ADD COLUMN topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL;

-- 2. Create an index to speed up filtering by topic
CREATE INDEX idx_posts_topic_id ON posts(topic_id);

-- 3. Drop the now-unnecessary junction table
DROP TABLE IF EXISTS post_topics;

```

</details>

<details>
<summary> Rating related
</summary>

```bash

-- 1. Alter your existing global posts table to add cached metrics
-- (Do not add this to your translations table)
ALTER TABLE posts
ADD COLUMN avg_rating NUMERIC(3, 2) DEFAULT 0.00,
ADD COLUMN total_ratings INT DEFAULT 0;

-- 2. Create the ratings history table to track individual user votes
CREATE TABLE post_ratings_history (
    id SERIAL PRIMARY KEY,
    post_id INT NOT NULL,
    user_id INT NOT NULL, -- Change to VARCHAR if you use UUIDs/Strings for user IDs
    rating_value INT NOT NULL CHECK (rating_value >= 1 AND rating_value <= 5),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    -- Constraint ensures a user can only have one row per post
    CONSTRAINT unique_user_post_rating UNIQUE (post_id, user_id)
);

-- gemini suggest

ALTER TABLE users
ALTER COLUMN password DROP NOT NULL;

ALTER TABLE users
ADD COLUMN provider VARCHAR(50) DEFAULT 'local',
ADD COLUMN provider_id VARCHAR(255);

ALTER TABLE users
ADD CONSTRAINT unique_provider_user UNIQUE (provider, provider_id);

-- again claude tips

-- Add to users table
ALTER TABLE users ADD COLUMN is_verified BOOLEAN DEFAULT false;
# ALTER TABLE users ADD COLUMN provider VARCHAR(20) DEFAULT 'local';
# ALTER TABLE users ADD COLUMN provider_id VARCHAR(255);

-- New table for verification tokens
CREATE TABLE email_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id Integer REFERENCES users(id) ON DELETE CASCADE,
  token UUID NOT NULL DEFAULT gen_random_uuid(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '24 hours',
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- For Privacy Policy data schema

ALTER TABLE users
ADD COLUMN policy_version VARCHAR(20) DEFAULT NULL,
ADD COLUMN policy_accepted_at TIMESTAMPTZ DEFAULT NULL;

-- Optional: Add a comment to the columns so other developers understand what they are for
COMMENT ON COLUMN users.policy_version IS 'Tracks the explicit version of the privacy policy accepted by the user at signup.';
COMMENT ON COLUMN users.policy_accepted_at IS 'The precise timestamp when the user checked the acceptance box.';

```

</details>

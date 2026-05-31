import express from "express";

import pool from "../config/database.js";
import userAuth from "../middleware/auth.js";

const ratingRouter = express.Router();
// Assuming you are using 'pg' (node-postgres) pool instance for database connections

/**
 * GET /api/rating/:postId
 * Body parameters: { postId: number }
 */
ratingRouter.get("/:postId", userAuth, async (req, res) => {
  const { postId } = req.params;
  const userId = req.user.id; // Populated by your userAuth middleware

  // 1. Basic Validation
  if (!postId) {
    return res.status(400).json({ error: "Post ID is required." });
  }

  // Get a client from the pool
  const client = await pool.connect();
  try {
    // 2. Query the history table for this specific user and post
    const query = `
      SELECT rating_value, created_at, updated_at 
      FROM post_ratings_history 
      WHERE post_id = $1 AND user_id = $2
    `;
    const result = await client.query(query, [postId, userId]);

    // 3. Handle whether a rating was found or not
    if (result.rows.length === 0) {
      // Option A: Return a 200 with hasRated: false (Often easier for frontend logic)
      return res.status(200).json({
        hasRated: false,
        rating: null,
        message: "User has not rated this post yet.",
      });

      /* 
      Option B: Alternatively, you can throw a 404 if you prefer:
      return res.status(404).json({ error: "Rating not found for this user." });
      */
    }

    // 4. Return the rating data
    const userRating = result.rows[0];
    return res.status(200).json({
      hasRated: true,
      rating: userRating.rating_value,
      updatedAt: userRating.updated_at || userRating.created_at,
    });
  } catch (error) {
    console.error("Error fetching user rating:", error);
    return res.status(500).json({ error: "Internal server error." });
  } finally {
    // Always release the database client back to the pool
    client.release();
  }
});

/**
 * POST /api/rating/:postId
 * Body parameters: { postId: number, rating: number }
 */
ratingRouter.post("/:postId", userAuth, async (req, res) => {
  const { postId } = req.params;
  const userId = req.user.id;
  const { rating } = req.body;

  // 1. Basic Validation
  if (!userId || !rating) {
    return res.status(400).json({ error: "userId and rating are required." });
  }

  const ratingVal = parseInt(rating);
  if (isNaN(ratingVal) || ratingVal < 1 || ratingVal > 5) {
    return res
      .status(400)
      .json({ error: "Rating must be an integer between 1 and 5." });
  }

  // Start a database transaction to ensure data integrity
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // 2. Fetch the current metrics of the post
    const postQuery =
      "SELECT avg_rating, total_ratings FROM posts WHERE id = $1 FOR UPDATE";
    const postResult = await client.query(postQuery, [postId]);

    if (postResult.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Post not found." });
    }

    let oldAvg = parseFloat(postResult.rows[0].avg_rating) || 0;
    let totalRatings = parseInt(postResult.rows[0].total_ratings) || 0;

    // 3. Check if this specific user has rated this post before
    const historyQuery =
      "SELECT rating_value FROM post_ratings_history WHERE post_id = $1 AND user_id = $2";
    const historyResult = await client.query(historyQuery, [postId, userId]);

    let newAvg = oldAvg;

    if (historyResult.rows.length > 0) {
      // SCENARIO A: User is UPDATING an existing rating
      const oldUserRating = historyResult.rows[0].rating_value;

      if (oldUserRating !== ratingVal) {
        // Update history table
        const updateHistory = `
                    UPDATE post_ratings_history 
                    SET rating_value = $1, updated_at = CURRENT_TIMESTAMP 
                    WHERE post_id = $2 AND user_id = $3
                `;
        await client.query(updateHistory, [ratingVal, postId, userId]);

        /* 
                  Mathematical Adjusting Formula for updating a value:
                  New Average = Old Average + ((New Value - Old Value) / Total Count)
                */
        newAvg = oldAvg + (ratingVal - oldUserRating) / totalRatings;
      }
      // If the old rating matches the new one, do nothing.
    } else {
      // SCENARIO B: Brand NEW rating from this user
      const insertHistory = `
                INSERT INTO post_ratings_history (post_id, user_id, rating_value) 
                VALUES ($1, $2, $3)
            `;
      await client.query(insertHistory, [postId, userId, ratingVal]);

      // Increment the overall vote count
      totalRatings += 1;

      /* 
              Mathematical Formula for adding a new value:
              New Average = Old Average + ((New Value - Old Average) / New Total Count)
            */
      newAvg = oldAvg + (ratingVal - oldAvg) / totalRatings;
    }

    // Round the new average to 2 decimal places for database cleanliness
    newAvg = Math.round(newAvg * 100) / 100;

    // 4. Update the global posts metrics cache
    const updatePostMetrics = `
            UPDATE posts 
            SET avg_rating = $1, total_ratings = $2 
            WHERE id = $3
        `;
    await client.query(updatePostMetrics, [newAvg, totalRatings, postId]);

    // Commit transaction blocks
    await client.query("COMMIT");

    return res.status(200).json({
      message: "Rating saved successfully",
      avgRating: newAvg,
      totalRatings: totalRatings,
    });
  } catch (error) {
    // Rollback database actions if anything fails mid-process
    await client.query("ROLLBACK");
    console.error("Error processing rating:", error);
    return res.status(500).json({ error: "Internal server error." });
  } finally {
    // Always release database client connection back to the connection pool
    client.release();
  }
});

export default ratingRouter;

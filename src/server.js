import express from "express";
import "dotenv/config";
import cookieParser from "cookie-parser";
import cors from "cors";

import pool from "./config/database.js";

import authRouter from "./routes/authRoutes.js";
import postsRouter from "./routes/postRoutes.js";
import profileRouter from "./routes/profileRoutes.js";
import imageRouter from "./routes/imageUploadRoutes.js";
import commentsRouter from "./routes/commentsRoutes.js";
import reportsRouter from "./routes/reportsRoutes.js";
import ratingRouter from "./routes/ratingRoutes.js";
import myBlogPostRouter from "./routes/myBlogPostRoutes.js";
import editorRouter from "./routes/editorRoutes.js";

const app = express();
const PORT = process.env.PORT;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Allow only specific domains
const allowedOrigins = ["http://localhost:3000", "https://mywebsite.com"];

app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests with no origin (mobile apps, curl, Postman)
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, origin || true); // ✅ reflect the origin back, not just `true`
      } else {
        callback(new Error("Not allowed by CORS"));
      }
    },
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: true,
  }),
);

// ✅ Explicitly handle preflight for ALL routes (must be before route definitions)
app.options("/{*path}", cors());

app.locals.pool = pool;

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "OK", message: "Server is running" });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({
    error: "Something went wrong!",
    message: err.message,
  });
});

// Use routes
// app.use("/api/users", userRoutes);
app.use("/api/posts", postsRouter);
app.use("/api/myblogs", myBlogPostRouter);
// app.use("/api/categories", categoryRoutes);
app.use("/api/auth", authRouter);
app.use("/api/profile", profileRouter);
app.use("/api/editor", editorRouter);
app.use("/api/images", imageRouter);
app.use("/api/comments", commentsRouter);
app.use("/api/reports", reportsRouter);
// app.use("/api/topic", topicRouter);
app.use("/api/rating", ratingRouter);

// 404 handler - as last Router for Error Handling
app.use((req, res) => {
  res.status(404).json({ error: "Route not found" });
});

// Server is Running Check
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});

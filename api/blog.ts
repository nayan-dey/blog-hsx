import type { VercelRequest, VercelResponse } from "@vercel/node";
import { Redis } from "@upstash/redis";
import crypto from "crypto";

/**
 * Redis client (Upstash)
 * Uses KV_* env vars (from Vercel / Upstash integration)
 */
const redis = new Redis({
  url: process.env.KV_REST_API_URL!,
  token: process.env.KV_REST_API_TOKEN!,
});

interface BlogPost {
  id: string;
  title: string;
  content: string;
  image?: string;
  created_by: string;
  published_at: string;
  updated_at: string;
  status: "draft" | "published";
}

/**
 * Helpers
 */
async function getAllBlogs(): Promise<BlogPost[]> {
  const ids = await redis.lrange<string>("blogs:index", 0, -1);
  if (!ids.length) return [];

  const blogs = await Promise.all(
    ids.map(async (id) => {
      const blog = await redis.get<BlogPost>(`blog:${id}`);
      return blog ?? null;
    })
  );

  return blogs.filter(Boolean) as BlogPost[];
}

/**
 * Main handler
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const { method, query } = req;

  // CORS
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (method === "OPTIONS") {
    return res.status(200).end();
  }

  try {
    switch (method) {
      case "GET":
        if (query.id) return getBlogDetails(req, res);
        return listAllBlogs(req, res);

      case "POST":
        return createBlog(req, res);

      case "PUT":
        return updateBlog(req, res);

      case "DELETE":
        return deleteBlog(req, res);

      default:
        return res.status(405).json({ error: "Method not allowed" });
    }
  } catch (error: any) {
    console.error("API Error:", error);
    return res.status(500).json({
      error: error?.message || "Internal server error",
    });
  }
}

/**
 * GET /api/blog
 */
async function listAllBlogs(req: VercelRequest, res: VercelResponse) {
  const { status, limit, offset = 0 } = req.query;

  let blogs = await getAllBlogs();

  if (status) {
    blogs = blogs.filter((b) => b.status === status);
  }

  const start = Number(offset);
  const end = limit ? start + Number(limit) : blogs.length;

  return res.status(200).json({
    success: true,
    count: blogs.slice(start, end).length,
    total: blogs.length,
    data: blogs.slice(start, end),
  });
}

/**
 * GET /api/blog?id=123
 */
async function getBlogDetails(req: VercelRequest, res: VercelResponse) {
  const { id } = req.query;

  if (!id || typeof id !== "string") {
    return res.status(400).json({ error: "Blog ID is required" });
  }

  const blog = await redis.get<BlogPost>(`blog:${id}`);

  if (!blog) {
    return res.status(404).json({ error: "Blog not found" });
  }

  return res.status(200).json({ success: true, data: blog });
}

/**
 * POST /api/blog
 */
async function createBlog(req: VercelRequest, res: VercelResponse) {
  const { title, content, image, created_by, status = "draft" } = req.body;

  if (!title || !content || !created_by) {
    return res.status(400).json({
      error: "Title, content, and created_by are required",
    });
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  const newBlog: BlogPost = {
    id,
    title,
    content,
    image,
    created_by,
    status,
    published_at: status === "published" ? now : "",
    updated_at: now,
  };

  await redis.set(`blog:${id}`, newBlog);
  await redis.lpush("blogs:index", id);

  return res.status(201).json({
    success: true,
    message: "Blog created successfully",
    data: newBlog,
  });
}

/**
 * PUT /api/blog?id=123
 */
async function updateBlog(req: VercelRequest, res: VercelResponse) {
  const { id } = req.query;
  const updates = req.body;

  if (!id || typeof id !== "string") {
    return res.status(400).json({ error: "Blog ID is required" });
  }

  const existing = await redis.get<BlogPost>(`blog:${id}`);

  if (!existing) {
    return res.status(404).json({ error: "Blog not found" });
  }

  const updatedBlog: BlogPost = {
    ...existing,
    ...updates,
    id: existing.id,
    updated_at: new Date().toISOString(),
    published_at:
      updates.status === "published" && !existing.published_at
        ? new Date().toISOString()
        : existing.published_at,
  };

  await redis.set(`blog:${id}`, updatedBlog);

  return res.status(200).json({
    success: true,
    message: "Blog updated successfully",
    data: updatedBlog,
  });
}

/**
 * DELETE /api/blog?id=123
 */
async function deleteBlog(req: VercelRequest, res: VercelResponse) {
  const { id } = req.query;

  if (!id || typeof id !== "string") {
    return res.status(400).json({ error: "Blog ID is required" });
  }

  const existing = await redis.get(`blog:${id}`);

  if (!existing) {
    return res.status(404).json({ error: "Blog not found" });
  }

  await redis.del(`blog:${id}`);
  await redis.lrem("blogs:index", 0, id);

  return res.status(200).json({
    success: true,
    message: "Blog deleted successfully",
    data: { id },
  });
}
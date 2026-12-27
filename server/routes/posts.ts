import express from "express";
const router = express.Router();
import { randomUUID } from "crypto";
import { moduleIdentity } from "../utils/moduleIdentity";
import authenticate from "../middleware/authenticate";
import { saveRecentActivity } from "../utils/recentActivity";

import { getOptionalAuthenticatedUser } from "../auth/tokens";
import { pool } from "../db";
import { respondWithCaughtError } from "../middleware/errorHandler";
import { createNotification } from "../utils/notificationSchema";
import { addResolvedAvatarUrl, addResolvedAvatarUrls } from "../utils/userAvatar";
import {
  canViewPost,
  getGroupPostAccess,
  postLinkPath,
} from "../utils/groupPostAccess";
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  createDownloadUrl,
  createPostAttachmentUploadUrl,
  validateAttachmentMetadata,
  verifyUploadedObject,
} from "../utils/r2Storage";

type PendingPostAttachment = {
  file_size: number;
  file_url?: string;
  mime_type: string;
  original_name: string;
  storage_key: string;
};

async function addDownloadUrlsToPost(post: any) {
  if (!post?.attachments?.length) {
    return post;
  }

  const attachments = await Promise.all(
    post.attachments.map(async (attachment: any) => ({
      ...attachment,
      file_url:
        attachment.file_url ||
        (await createDownloadUrl(attachment.storage_key)),
    })),
  );

  return {
    ...post,
    attachments,
  };
}

function getOptionalUserId(req) {
  return getOptionalAuthenticatedUser(req.headers.authorization)?.id ?? null;
}

// GET /api/posts — fetch all posts
router.get("/", async (req, res) => {
  // do not use authenticate => can view posts without logging in
  try {
    const { topic, sort, search } = req.query;
    const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) return res.status(400).json({ error: "Invalid feed offset" });
    const userId = getOptionalUserId(req);
    const params = [];
    let moduleFilter: ReturnType<typeof moduleIdentity> | undefined;
    if (req.query.module_year !== undefined || req.query.module_code !== undefined) {
      try { moduleFilter = moduleIdentity(req.query.module_year, req.query.module_code); }
      catch { return res.status(400).json({error:"Invalid module filter"}); }
    }
    if (req.query.following === "true" && !userId) return res.status(401).json({error:"Sign in to view followed discussions"});

    const upvotedSelect = userId
      ? `EXISTS (
          SELECT 1 FROM post_upvotes pu
          WHERE pu.post_id = p.id AND pu.user_id = $${params.push(userId)}
        )`
      : "false";

    let query = `
      SELECT 
        p.*,
        COALESCE(p.published_at, p.created_at) as post_date,
        CASE 
          WHEN p.is_anonymous = true THEN 'Anonymous'
          WHEN p.user_id IS NULL THEN '[Deleted user]'
          ELSE u.username
        END as username,
        CASE
          WHEN p.is_anonymous = true THEN NULL
          ELSE u.avatar_url
        END as avatar_url,
        CASE
          WHEN p.is_anonymous = true THEN NULL
          ELSE u.avatar_storage_key
        END as avatar_storage_key,
        COUNT(DISTINCT c.id) as comment_count,
        COUNT(DISTINCT pa.id) as attachment_count,
        COALESCE(
          jsonb_agg(
            DISTINCT jsonb_build_object(
              'id', pa.id,
              'original_name', pa.original_name,
              'storage_key', pa.storage_key,
              'mime_type', pa.mime_type,
              'file_size', pa.file_size,
              'file_url', pa.file_url
            )
          ) FILTER (WHERE pa.id IS NOT NULL),
          '[]'::jsonb
        ) as attachments,
        ${upvotedSelect} as upvoted
      FROM posts p
      LEFT JOIN users u ON p.user_id = u.id
      LEFT JOIN comments c ON c.post_id = p.id
      LEFT JOIN post_attachments pa ON pa.post_id = p.id
      WHERE p.group_id IS NULL
    `;

    if (moduleFilter) {
      query += ` AND p.module_year=$${params.push(moduleFilter.year)} AND p.module_code=$${params.push(moduleFilter.code)}`;
    }
    if (req.query.following === "true") {
      const index = params.push(userId);
      query += ` AND (EXISTS (SELECT 1 FROM module_follows f WHERE f.user_id=$${index} AND f.module_year=p.module_year AND f.module_code=p.module_code)
        OR EXISTS (SELECT 1 FROM topic_follows t WHERE t.user_id=$${index} AND t.topic=p.topic))`;
    }
    if (topic && topic !== "All") {
      params.push(topic);
      query += ` AND p.topic = $${params.length}`; // add to query condition
    }

    if (search) {
      params.push(`%${search}%`);
      query += ` AND (p.title ILIKE $${params.length} OR p.content ILIKE $${params.length})`;
    }

    query += ` GROUP BY p.id, u.username, u.avatar_url, u.avatar_storage_key`;
    query +=
      sort === "popular"
        ? " ORDER BY p.upvotes DESC, COALESCE(p.published_at, p.created_at) DESC, p.id DESC"
        : " ORDER BY COALESCE(p.published_at, p.created_at) DESC, p.id DESC";

    query += ` LIMIT 50 OFFSET $${params.push(offset)}`;
    const result = await pool.query(query, params);
    const posts = await Promise.all(result.rows.map(addDownloadUrlsToPost));
    res.json(await addResolvedAvatarUrls(posts));
  } catch (err) {
    respondWithCaughtError(req, res, err);
  }
});

router.post("/attachments/presign", authenticate, async (req, res) => {
  try {
    const files = Array.isArray(req.body.files) ? req.body.files : [];

    if (files.length === 0) {
      return res.status(400).json({ error: "No files selected" });
    }

    if (files.length > MAX_ATTACHMENTS_PER_MESSAGE) { // validate
      return res.status(400).json({ error: "You can attach up to 5 files" });
    }

    const uploads = await Promise.all(
      files.map(
        async (file: {
          client_id?: string;
          file_size: number;
          mime_type: string;
          original_name: string;
        }) => {
          validateAttachmentMetadata(file); // validates each proposed file

          const upload = await createPostAttachmentUploadUrl({
            mimeType: file.mime_type,
            originalName: file.original_name,
            userId: req.user.id,
          });

          return {
            client_id: file.client_id,
            file_size: file.file_size,
            file_url: upload.fileUrl, // public url
            mime_type: file.mime_type,
            original_name: file.original_name,
            storage_key: upload.storageKey,
            upload_url: upload.uploadUrl,
          };
        },
      ),
    );

    res.json({ uploads });
  } catch (err) {
    respondWithCaughtError(req, res, err, { statusCode: 400 });
  }
});

// POST /api/posts — create a new post
router.post("/", authenticate, async (req, res) => {
  // use authenticate: only logged-in users can create posts
  try {
    const { title, content, topic, is_anonymous } = req.body;
    let moduleTag: ReturnType<typeof moduleIdentity> | undefined;
    if (req.body.module_code != null || req.body.module_year != null) {
      try { moduleTag=moduleIdentity(req.body.module_year,req.body.module_code); }
      catch { return res.status(400).json({error:"Invalid module tag"}); }
      if (topic !== "Modules") return res.status(400).json({error:"Module tags require the Modules topic"});
    }
    const attachments: PendingPostAttachment[] = Array.isArray(
      req.body.attachments,
    )
      ? req.body.attachments
      : [];

    if (!title || !topic) {
      return res.status(400).json({ error: "Title and topic are required" });
    }

    if (attachments.length > MAX_ATTACHMENTS_PER_MESSAGE) {
      return res.status(400).json({ error: "You can attach up to 5 files" });
    }

    try {
      attachments.forEach((attachment) => {
        validateAttachmentMetadata(attachment);

        if (!attachment.storage_key.startsWith(`posts/${req.user.id}/`)) {
          throw new Error("Attachment upload key is invalid");
        }
      });

      await Promise.all(
        attachments.map((attachment) =>
          verifyUploadedObject({
            fileSize: attachment.file_size,
            mimeType: attachment.mime_type,
            storageKey: attachment.storage_key,
          }),
        ),
      );
    } catch (err) {
      return respondWithCaughtError(req, res, err, { statusCode: 400 });
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const result = await client.query(
        `INSERT INTO posts (user_id, title, content, topic, is_anonymous, published_at, module_code, module_year)
         VALUES ($1, $2, $3, $4, $5, NOW(), $6, $7)
         RETURNING *`,
        [req.user.id, title, content, topic, is_anonymous || false, moduleTag?.code ?? null, moduleTag?.year ?? null],
      );
      const post = result.rows[0];

      // insert post upload metadata to db
      for (const attachment of attachments) {
        await client.query(
          `INSERT INTO post_attachments (
             id,
             post_id,
             original_name,
             storage_provider,
             storage_key,
             mime_type,
             file_size,
             file_url
           )
           VALUES ($1, $2, $3, 'r2', $4, $5, $6, $7)`,
          [
            randomUUID(),
            post.id,
            attachment.original_name,
            attachment.storage_key,
            attachment.mime_type,
            attachment.file_size,
            attachment.file_url || "",
          ],
        );
      }

      await client.query("COMMIT");
      res.json(post);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    respondWithCaughtError(req, res, err);
  }
});

// POST /api/posts/:id/upvote — toggle upvote
router.post("/:id/upvote", authenticate, async (req, res) => {
  try {
    const id = req.params.id as string;
    const userId = req.user.id;
    const access = await getGroupPostAccess(id, userId);

    if (!canViewPost(access)) {
      return res.status(404).json({ error: "Post not found" });
    }

    const existing = await pool.query(
      "SELECT 1 FROM post_upvotes WHERE user_id=$1 AND post_id=$2",
      [userId, id],
    );

    if (existing.rows.length > 0) {
      // already upvoted => remove upvote
      await pool.query(
        "DELETE FROM post_upvotes WHERE user_id=$1 AND post_id=$2",
        [userId, id],
      );
      await pool.query("UPDATE posts SET upvotes = upvotes - 1 WHERE id=$1", [
        id,
      ]); // decreases the upvote count by 1
      res.json({ upvoted: false });
    } else {
      await pool.query("INSERT INTO post_upvotes VALUES ($1, $2)", [
        userId,
        id,
      ]);
      await pool.query("UPDATE posts SET upvotes = upvotes + 1 WHERE id=$1", [
        id,
      ]);

      // send notification to the user whose post is being upvoted
      const notificationTarget = await pool.query(
        `SELECT p.user_id, p.title, p.group_id, u.username AS actor_username
         FROM posts p
         JOIN users u ON u.id = $1
         WHERE p.id = $2`,
        [userId, id],
      );
      const target = notificationTarget.rows[0];

      await createNotification({
        actorId: userId,
        linkPath: postLinkPath(id, target.group_id),
        message: `${target.actor_username} upvoted your post "${target.title}"`,
        postId: id,
        recipientId: target.user_id,
        type: "post_upvote",
      });

      res.json({ upvoted: true });
    }
  } catch (err) {
    respondWithCaughtError(req, res, err);
  }
});

// DELETE /api/posts/:id — only the author can delete their post
router.delete("/:id", authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      "DELETE FROM posts WHERE id = $1 AND user_id = $2 RETURNING id",
      [req.params.id, req.user.id],
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: "Post not found or not yours to delete" });
    }

    res.json({ deleted: true, id: result.rows[0].id });
  } catch (err) {
    respondWithCaughtError(req, res, err);
  }
});

// GET /api/posts/:id — get a single post by its post id
router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const userId = getOptionalUserId(req);
    const params = [id];

    const upvotedSelect = userId
      ? `EXISTS (
          SELECT 1 FROM post_upvotes pu
          WHERE pu.post_id = p.id AND pu.user_id = $${params.push(userId)}
        )`
      : "false";

    const result = await pool.query(
      `SELECT 
        p.*,
        COALESCE(p.published_at, p.created_at) as post_date,
        CASE
          WHEN p.is_anonymous = true THEN 'Anonymous'
          WHEN p.user_id IS NULL THEN '[Deleted user]'
          ELSE u.username
        END as username,
        CASE
          WHEN p.is_anonymous = true THEN NULL
          ELSE u.avatar_url
        END as avatar_url,
        CASE
          WHEN p.is_anonymous = true THEN NULL
          ELSE u.avatar_storage_key
        END as avatar_storage_key,
        ${upvotedSelect} as upvoted
       FROM posts p
       LEFT JOIN users u ON p.user_id = u.id
       WHERE p.id = $1 AND p.group_id IS NULL`,
      params,
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Post not found" });
    }

    await saveRecentActivity(userId, "post", id); // for the recent activities part
    
    // loading attachments for a post
    const attachmentsResult = await pool.query(
      `SELECT id, original_name, storage_key, mime_type, file_size, file_url, created_at
       FROM post_attachments
       WHERE post_id = $1
       ORDER BY created_at ASC`,
      [id],
    );
    const post = await addDownloadUrlsToPost({
      ...result.rows[0],
      attachments: attachmentsResult.rows,
    });

    res.json(await addResolvedAvatarUrl(post));
  } catch (err) {
    respondWithCaughtError(req, res, err);
  }
});

export default router;

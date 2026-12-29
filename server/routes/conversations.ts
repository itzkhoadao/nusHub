import { currentTraceparent } from "../observability/tracing";
import { isBlocked, lockContactPair, lockDirectContact } from "../auth/contactPolicy";
import express from "express";
import { createHash } from "node:crypto";
import { readRequiredIdempotencyKey, requestFingerprint } from "../middleware/idempotency";
import type { PoolClient } from "pg";
import { pool } from "../db";
import authenticate from "../middleware/authenticate";
import { respondWithCaughtError } from "../middleware/errorHandler";
import { getSocketServer } from "../socket";
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  createDownloadUrl,
  createSignedDownloadUrl,
  createUploadUrl,
  getPublicFileUrl,
  validateAttachmentMetadata,
  verifyUploadedObject,
} from "../utils/r2Storage";

const router = express.Router();

type PendingAttachment = {
  file_size: number;
  file_url?: string;
  mime_type: string;
  original_name: string;
  storage_key: string;
};

async function resolveStoredAvatarUrl(
  avatarUrl?: string | null,
  storageKey?: string | null,
) {
  if (!storageKey) {
    return avatarUrl || null;
  }

  const publicAvatarUrl = getPublicFileUrl(storageKey);

  if (publicAvatarUrl) {
    return publicAvatarUrl;
  }

  return createDownloadUrl(storageKey);
}

async function addResolvedConversationAvatar(conversation: any) {
  if (!conversation) {
    return conversation;
  }

  return {
    ...conversation,
    other_avatar_url: await resolveStoredAvatarUrl(
      conversation.other_avatar_url,
      conversation.other_avatar_storage_key,
    ),
  };
}

async function addResolvedMessageAvatar(message: any) {
  if (!message) {
    return message;
  }

  return {
    ...message,
    sender_avatar_url: await resolveStoredAvatarUrl(
      message.sender_avatar_url,
      message.sender_avatar_storage_key,
    ),
  };
}

async function addDownloadUrlsToMessage(message: any) {
  const messageWithAvatar = await addResolvedMessageAvatar(message);

  if (!messageWithAvatar?.attachments?.length) {
    return messageWithAvatar;
  }

  // Chat attachments are always served using short-lived signed URLs.
  const attachments = await Promise.all(
    messageWithAvatar.attachments.map(async (attachment: any) => ({
      ...attachment,
      file_url:
        await createSignedDownloadUrl(attachment.storage_key || attachment.stored_name),
    })),
  );

  return {
    ...messageWithAvatar,
    attachments,
  };
}

async function addDownloadUrlsToMessages(messages: any[]) {
  return Promise.all(messages.map((message) => addDownloadUrlsToMessage(message)));
}

// creates a unique key for a direct chat between 2 users
function createDirectKey(firstUserId: string, secondUserId: string) {
  return [firstUserId, secondUserId].sort().join(":");
}

// check if a particular user is in a particular conversation
async function ensureConversationParticipant(
  conversationId: string,
  userId: string,
) {
  const result = await pool.query(
    `SELECT 1
     FROM conversation_participants
     WHERE conversation_id = $1 AND user_id = $2`,
    [conversationId, userId],
  );

  return result.rows.length > 0;
}

// adds both users into the DIRECT conversation
async function addDirectParticipants(
  client: PoolClient,
  conversationId: string,
  currentUserId: string,
  otherUserId: string,
) {
  await client.query(
    `INSERT INTO conversation_participants (conversation_id, user_id)
     VALUES ($1, $2), ($1, $3)
     ON CONFLICT (conversation_id, user_id) DO NOTHING`,
    [conversationId, currentUserId, otherUserId],
  );
}

// gets conversation info to return to frontend
// returns info like conversation id, conversation type, other user info, last message, last sender
// only return this conversation if the current user is a participant
// returns the newest non-deleted message of the conversation
async function getConversationSummary(conversationId: string, userId: string) {
  const result = await pool.query(
    `SELECT
       c.id,
       c.type,
       c.created_at,
       c.updated_at,
       other_user.id AS other_user_id,
       other_user.username AS other_username,
       NULL::text AS other_email,
       other_user.avatar_url AS other_avatar_url,
       other_user.avatar_storage_key AS other_avatar_storage_key,
       last_message.id AS last_message_id,
       last_message.body AS last_message_body,
       last_message.created_at AS last_message_created_at,
       COALESCE(last_message.attachment_count, 0)::int AS last_attachment_count,
       last_sender.id AS last_sender_id,
       last_sender.username AS last_sender_username,
       COALESCE(unread_state.unread_count, 0)::int AS unread_count
     FROM conversations c
     JOIN conversation_participants current_participant
       ON current_participant.conversation_id = c.id
      AND current_participant.user_id = $2
     LEFT JOIN conversation_participants other_participant
       ON other_participant.conversation_id = c.id
      AND other_participant.user_id <> $2
     LEFT JOIN users other_user
       ON other_user.id = other_participant.user_id
     LEFT JOIN LATERAL (
       SELECT
         id,
         sender_id,
         body,
         created_at,
         (
           SELECT COUNT(*)::int
           FROM message_attachments
           WHERE message_id = messages.id
         ) AS attachment_count
       FROM messages
       WHERE conversation_id = c.id AND deleted_at IS NULL
       ORDER BY created_at DESC
       LIMIT 1
     ) last_message ON true
     LEFT JOIN users last_sender
       ON last_sender.id = last_message.sender_id
     LEFT JOIN LATERAL (
       SELECT COUNT(*) AS unread_count
       FROM messages unread_message
       WHERE unread_message.conversation_id = c.id
         AND unread_message.deleted_at IS NULL
         AND unread_message.sender_id IS DISTINCT FROM $2
         AND (
           current_participant.last_read_at IS NULL
           OR unread_message.created_at > current_participant.last_read_at
         )
     ) unread_state ON true
     WHERE c.id = $1`,
    [conversationId, userId],
  );

  return addResolvedConversationAvatar(result.rows[0]);
}

export async function getMessageById(messageId: string, database: Pick<PoolClient, "query"> = pool, access?: {conversationId:string;userId:string}) {
  const result = await database.query(
    `SELECT
       m.id, m.sequence::text AS sequence,
       m.conversation_id,
       m.sender_id,
       u.username AS sender_username,
       u.avatar_url AS sender_avatar_url,
       u.avatar_storage_key AS sender_avatar_storage_key,
       m.reply_to_message_id,
       reply_message.body AS reply_to_body,
       reply_message.sender_id AS reply_to_sender_id,
       reply_sender.username AS reply_to_sender_username,
       m.body,
       m.created_at,
       m.edited_at,
       m.deleted_at,
       COALESCE(attachments.items, '[]'::json) AS attachments,
       COALESCE(read_state.seen_by_count, 0)::int AS seen_by_count,
       COALESCE(read_state.recipient_count, 0)::int AS recipient_count,
       read_state.last_seen_at,
       CASE
         WHEN COALESCE(read_state.recipient_count, 0) > 0
          AND COALESCE(read_state.seen_by_count, 0) >= read_state.recipient_count
         THEN 'seen'
         ELSE 'sent'
       END AS status
     FROM messages m
     LEFT JOIN users u ON u.id = m.sender_id
     LEFT JOIN messages reply_message
       ON reply_message.id = m.reply_to_message_id
      AND reply_message.deleted_at IS NULL
     LEFT JOIN users reply_sender
       ON reply_sender.id = reply_message.sender_id
     LEFT JOIN LATERAL (
       SELECT json_agg(
         json_build_object(
           'id', ma.id,
           'original_name', ma.original_name,
           'stored_name', ma.stored_name,
           'storage_key', ma.storage_key,
           'mime_type', ma.mime_type,
           'file_size', ma.file_size,
           'file_url', ma.file_url
         )
         ORDER BY ma.created_at ASC
       ) AS items
       FROM message_attachments ma
       WHERE ma.message_id = m.id
     ) attachments ON true
     LEFT JOIN LATERAL (
       SELECT
         COUNT(*) FILTER (
           WHERE cp.user_id IS DISTINCT FROM m.sender_id
             AND cp.last_read_at IS NOT NULL
             AND cp.last_read_at >= m.created_at
         ) AS seen_by_count,
         COUNT(*) FILTER (
           WHERE cp.user_id IS DISTINCT FROM m.sender_id
         ) AS recipient_count,
         MAX(cp.last_read_at) FILTER (
           WHERE cp.user_id IS DISTINCT FROM m.sender_id
             AND cp.last_read_at IS NOT NULL
             AND cp.last_read_at >= m.created_at
         ) AS last_seen_at
       FROM conversation_participants cp
       WHERE cp.conversation_id = m.conversation_id
     ) read_state ON true
     WHERE m.id = $1
       ${access ? "AND m.conversation_id=$2 AND EXISTS(SELECT 1 FROM conversation_participants p WHERE p.conversation_id=m.conversation_id AND p.user_id=$3)" : ""}`,
    access ? [messageId,access.conversationId,access.userId] : [messageId],
  );

  return addDownloadUrlsToMessage(result.rows[0]);
}

// POST /api/conversations/direct/:userId
// finds or creates the one-to-one conversation between the logged-in user and another user.
router.post("/direct/:userId", authenticate, async (req, res) => {
  const currentUserId = req.user.id;
  const otherUserId = req.params.userId as string;

  if (currentUserId === otherUserId) {
    return res.status(400).json({ error: "You cannot start a chat with yourself" });
  }

  const client = await pool.connect();

  try {
    const otherUserResult = await client.query(
      "SELECT id FROM users WHERE id = $1",
      [otherUserId],
    );

    if (otherUserResult.rows.length === 0) {
      return res.status(404).json({ error: "User not found" });
    }

    const directKey = createDirectKey(currentUserId, otherUserId);

    await client.query("BEGIN");

    await lockContactPair(client,currentUserId,otherUserId);
    if(await isBlocked(currentUserId,otherUserId,client)){await client.query("ROLLBACK");return res.status(403).json({error:"Contact is unavailable"});}
    const conversationResult = await client.query(
      `INSERT INTO conversations (type, direct_key)
       VALUES ('direct', $1)
       ON CONFLICT (direct_key)
       DO UPDATE SET updated_at = conversations.updated_at
       RETURNING id`,
      [directKey],
    );

    const conversationId = conversationResult.rows[0].id;
    await addDirectParticipants(
      client,
      conversationId,
      currentUserId,
      otherUserId,
    );

    await client.query("COMMIT");

    const conversation = await getConversationSummary(
      conversationId,
      currentUserId,
    );

    res.json({ conversation });
  } catch (err) {
    await client.query("ROLLBACK");
    respondWithCaughtError(req, res, err);
  } finally {
    client.release();
  }
});

// GET /api/conversations
// Lists all conversations for the logged-in user, newest activity first.
router.get("/", authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
         c.id,
         c.type,
         c.created_at,
         c.updated_at,
         other_user.id AS other_user_id,
         other_user.username AS other_username,
         NULL::text AS other_email,
         other_user.avatar_url AS other_avatar_url,
         other_user.avatar_storage_key AS other_avatar_storage_key,
         last_message.id AS last_message_id,
         last_message.body AS last_message_body,
         last_message.created_at AS last_message_created_at,
         COALESCE(last_message.attachment_count, 0)::int AS last_attachment_count,
         last_sender.id AS last_sender_id,
         last_sender.username AS last_sender_username,
         COALESCE(unread_state.unread_count, 0)::int AS unread_count
       FROM conversations c
       JOIN conversation_participants current_participant
         ON current_participant.conversation_id = c.id
        AND current_participant.user_id = $1
       LEFT JOIN conversation_participants other_participant
         ON other_participant.conversation_id = c.id
        AND other_participant.user_id <> $1
       LEFT JOIN users other_user
         ON other_user.id = other_participant.user_id
       LEFT JOIN LATERAL (
         SELECT
           id,
           sender_id,
           body,
           created_at,
           (
             SELECT COUNT(*)::int
             FROM message_attachments
             WHERE message_id = messages.id
           ) AS attachment_count
         FROM messages
         WHERE conversation_id = c.id AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT 1
       ) last_message ON true
       LEFT JOIN users last_sender
         ON last_sender.id = last_message.sender_id
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS unread_count
         FROM messages unread_message
         WHERE unread_message.conversation_id = c.id
           AND unread_message.deleted_at IS NULL
           AND unread_message.sender_id IS DISTINCT FROM $1
           AND (
             current_participant.last_read_at IS NULL
             OR unread_message.created_at > current_participant.last_read_at
           )
       ) unread_state ON true
       ORDER BY COALESCE(last_message.created_at, c.updated_at) DESC`,
      [req.user.id],
    );

    res.json(await Promise.all(result.rows.map(addResolvedConversationAvatar)));
  } catch (err) {
    respondWithCaughtError(req, res, err);
  }
});

router.get("/:id/messages/:messageId",authenticate,async(req,res,next)=>{
  try{
    const id=String(req.params.id),messageId=String(req.params.messageId);
    if(![id,messageId].every(value=>/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value))){res.sendStatus(404);return;}
    const message=await getMessageById(messageId,pool,{conversationId:id,userId:req.user.id});
    if(!message){res.sendStatus(404);return;}
    res.set("Cache-Control","private, no-store").json(message);
  }catch(error){next(error);}
});
// GET /api/conversations/:id/messages
// Loads message history for a conversation the logged-in user belongs to.
router.get("/:id/messages", authenticate, async (req, res) => {
  try {
    const id = req.params.id as string;
    const isParticipant = await ensureConversationParticipant(id, req.user.id);

    if (!isParticipant) {
      return res.status(404).json({ error: "Conversation not found" });
    }

    const before = req.query.before;
    const after = req.query.after;
    const validCursor = (value: unknown) => typeof value === "string" && /^\d{1,18}$/.test(value);
    if ((before !== undefined && !validCursor(before)) || (after !== undefined && !validCursor(after)) || (before !== undefined && after !== undefined)) return res.status(400).json({ error: "Invalid cursor" });

    const result = await pool.query(
      `WITH page AS (SELECT * FROM messages WHERE conversation_id=$1
        AND ($2::bigint IS NULL OR sequence < $2)
        AND ($3::bigint IS NULL OR sequence > $3)
        ORDER BY sequence ${after === undefined ? "DESC" : "ASC"} LIMIT 50)
       SELECT
         m.id, m.sequence::text AS sequence,
         m.conversation_id,
         m.sender_id,
         u.username AS sender_username,
         u.avatar_url AS sender_avatar_url,
         u.avatar_storage_key AS sender_avatar_storage_key,
         m.reply_to_message_id,
         reply_message.body AS reply_to_body,
         reply_message.sender_id AS reply_to_sender_id,
         reply_sender.username AS reply_to_sender_username,
         m.body,
         m.created_at,
         m.edited_at,
         m.deleted_at,
         COALESCE(attachments.items, '[]'::json) AS attachments,
         COALESCE(read_state.seen_by_count, 0)::int AS seen_by_count,
         COALESCE(read_state.recipient_count, 0)::int AS recipient_count,
         read_state.last_seen_at,
         CASE
           WHEN COALESCE(read_state.recipient_count, 0) > 0
            AND COALESCE(read_state.seen_by_count, 0) >= read_state.recipient_count
           THEN 'seen'
           ELSE 'sent'
         END AS status
       FROM page m
       LEFT JOIN users u ON u.id = m.sender_id
       LEFT JOIN messages reply_message
         ON reply_message.id = m.reply_to_message_id
        AND reply_message.deleted_at IS NULL
       LEFT JOIN users reply_sender
         ON reply_sender.id = reply_message.sender_id
       LEFT JOIN LATERAL (
         SELECT json_agg(
           json_build_object(
             'id', ma.id,
             'original_name', ma.original_name,
             'stored_name', ma.stored_name,
             'storage_key', ma.storage_key,
             'mime_type', ma.mime_type,
             'file_size', ma.file_size,
             'file_url', ma.file_url
           )
           ORDER BY ma.created_at ASC
         ) AS items
         FROM message_attachments ma
         WHERE ma.message_id = m.id
       ) attachments ON true
       LEFT JOIN LATERAL (
         SELECT
           COUNT(*) FILTER (
             WHERE cp.user_id IS DISTINCT FROM m.sender_id
               AND cp.last_read_at IS NOT NULL
               AND cp.last_read_at >= m.created_at
           ) AS seen_by_count,
           COUNT(*) FILTER (
             WHERE cp.user_id IS DISTINCT FROM m.sender_id
           ) AS recipient_count,
           MAX(cp.last_read_at) FILTER (
             WHERE cp.user_id IS DISTINCT FROM m.sender_id
               AND cp.last_read_at IS NOT NULL
               AND cp.last_read_at >= m.created_at
           ) AS last_seen_at
         FROM conversation_participants cp
         WHERE cp.conversation_id = m.conversation_id
       ) read_state ON true
       ORDER BY m.sequence ${after === undefined ? "DESC" : "ASC"}`,
      [id, before ?? null, after ?? null],
    );

    res.json(await addDownloadUrlsToMessages(after === undefined ? result.rows.reverse() : result.rows));
  } catch (err) {
    respondWithCaughtError(req, res, err);
  }
});

// POST /api/conversations/:id/read
// Marks the current user's read position in a conversation and notifies other participants
router.post("/:id/read", authenticate, async (req, res) => {
  try {
    const id = req.params.id as string; // get conversation id
    const isParticipant = await ensureConversationParticipant(id, req.user.id);

    if (!isParticipant) {
      return res.status(404).json({ error: "Conversation not found" });
    }

    const result = await pool.query(
      `UPDATE conversation_participants
       SET last_read_at = NOW()
       WHERE conversation_id = $1 AND user_id = $2
       RETURNING conversation_id, user_id, last_read_at`,
      [id, req.user.id],
    ); // update conversation's last_read_at

    // frontend receives this as MessageReadReceipt
    const readReceipt = result.rows[0];

    const participants = await pool.query(
      `SELECT user_id
       FROM conversation_participants
       WHERE conversation_id = $1 AND user_id <> $2`,
      [id, req.user.id],
    ); // elects everyone in the conversation except current user

    const io = getSocketServer();
    participants.rows.forEach((participant) => {
      io?.to(`user:${participant.user_id}`).emit("message:read", readReceipt);
    }); // emits "message:read" event to every other users

    res.json(readReceipt);
  } catch (err) {
    respondWithCaughtError(req, res, err);
  }
});

router.post("/:id/attachments/presign", authenticate, async (req, res) => {
  try {
    // user must belong to the conversation
    const id = req.params.id as string;
    const isParticipant = await ensureConversationParticipant(id, req.user.id);

    if (!isParticipant) {
      return res.status(404).json({ error: "Conversation not found" });
    }

    const files = Array.isArray(req.body.files) ? req.body.files : [];

    if (files.length === 0) {
      return res.status(400).json({ error: "No files selected" });
    }

    if (files.length > MAX_ATTACHMENTS_PER_MESSAGE) {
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
          validateAttachmentMetadata(file);

          const upload = await createUploadUrl({
            conversationId: id,
            mimeType: file.mime_type,
            originalName: file.original_name,
          });

          return {
            client_id: file.client_id,
            file_size: file.file_size,
            file_url: upload.fileUrl,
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

// POST /api/conversations/:id/messages
// Sends a message by saving it to the database.
router.post("/:id/messages", authenticate, async (req, res) => {
  try {
    const id = req.params.id as string;
    const body =
      typeof req.body.body === "string" ? req.body.body.trim() : "";
    const attachments: PendingAttachment[] = Array.isArray(req.body.attachments)
      ? req.body.attachments
      : [];

    // the message that this message is replying to
    const replyToMessageId = req.body.reply_to_message_id || null;
    const messageKey = readRequiredIdempotencyKey(req);
    const requestHash = requestFingerprint(req);

    if (attachments.length > MAX_ATTACHMENTS_PER_MESSAGE) {
      return res.status(400).json({ error: "You can attach up to 5 files" });
    }

    try {
      // backend validates attachment metadata again
      attachments.forEach((attachment) => {
        validateAttachmentMetadata(attachment);

        if (!attachment.storage_key.startsWith(`chat/${id}/`)) {
          throw new Error("Attachment upload key is invalid");
        }
      });
    } catch (err) {
      return respondWithCaughtError(req, res, err, { statusCode: 400 });
    }

    if (!body && attachments.length === 0) {
      return res.status(400).json({ error: "Message cannot be empty" });
    }

    const isParticipant = await ensureConversationParticipant(id, req.user.id);

    if (!isParticipant) {
      return res.status(404).json({ error: "Conversation not found" });
    }

    try {
      // verifying uploaded R2 object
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

    if (replyToMessageId) {
      const replyTarget = await pool.query(
        `SELECT 1
         FROM messages
         WHERE id = $1
           AND conversation_id = $2
           AND deleted_at IS NULL`,
        [replyToMessageId, id],
      ); // find the message that this message is replying to

      if (replyTarget.rows.length === 0) { // if not found, return error right here
        return res.status(400).json({ error: "Reply target is invalid" });
      }
    }

    const client = await pool.connect();
    let messageId: string;

    try {
      await client.query("BEGIN");

      if(await lockDirectContact(client,id,req.user.id)){await client.query("ROLLBACK");return res.status(403).json({error:"Contact is unavailable"});}
      await client.query("SELECT id FROM conversations WHERE id = $1 FOR UPDATE", [id]);
      const existing = await client.query("SELECT id, request_hash FROM messages WHERE conversation_id = $1 AND sender_id = $2 AND client_message_key = $3", [id, req.user.id, messageKey]);
      if (existing.rowCount) {
        await client.query("COMMIT");
        if (existing.rows[0].request_hash !== requestHash && existing.rows[0].request_hash !== createHash("sha256").update(JSON.stringify({ body, attachments, replyToMessageId })).digest("hex")) return res.status(409).json({ error: "Message key already used" });
        return res.status(201).json(await getMessageById(existing.rows[0].id, client));
      }
      const result = await client.query(
        `INSERT INTO messages (conversation_id, sender_id, body, reply_to_message_id, client_message_key, request_hash)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [id, req.user.id, body, replyToMessageId, messageKey, requestHash],
      );
      messageId = result.rows[0].id;
      const traceparent=currentTraceparent();
      if(traceparent)await client.query("UPDATE message_outbox SET traceparent=$2 WHERE message_id=$1",[messageId,traceparent]);

      // insert attachment rows
      for (const attachment of attachments) {
        await client.query(
          `INSERT INTO message_attachments
             (
               message_id,
               original_name,
               stored_name,
               storage_provider,
               storage_key,
               mime_type,
               file_size,
               file_url
             )
           VALUES ($1, $2, $3, 'r2', $4, $5, $6, $7)`,
          [
            messageId,
            attachment.original_name,
            attachment.storage_key,
            attachment.storage_key,
            attachment.mime_type,
            attachment.file_size,
            "",
          ],
        );
      }

      await client.query(
        "UPDATE conversations SET updated_at = NOW() WHERE id = $1",
        [id],
      );

      await client.query(
        `UPDATE conversation_participants
         SET last_read_at = NOW()
         WHERE conversation_id = $1 AND user_id = $2`,
        [id, req.user.id],
      );

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    const message = await getMessageById(messageId); // the message being sent

    res.status(201).json(message);
  } catch (err) {
    respondWithCaughtError(req, res, err);
  }
});

export default router;

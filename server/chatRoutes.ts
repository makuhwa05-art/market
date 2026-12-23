import express from 'express';
import { and, count, desc, eq, inArray, ne, or } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { chatConversations, chatMessages, datingBlocks, users } from '../src/db/schema.ts';
import { normalizeLanguageCode } from '../src/i18n/translations.ts';
import { checkActionQuota, getPlatformConfig } from './limitsAndConfig.ts';
import { notifyUser } from './repository.ts';
import { createRateLimiter, getClientIp } from './security.ts';
import { translateTextWithGemini } from './translateService.ts';
import { emitRealtimeEvent } from './realtimeBus.ts';
import { isUserAccountApproved, isUserBlueVerifiedSql } from './verificationService.ts';

type DbUser = typeof users.$inferSelect;

interface AuthedUserRequest extends express.Request {
  currentUser?: DbUser;
}

function cleanText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function formatCleanDisplayName(rawName: string | null | undefined): string {
  if (!rawName) return 'Member';
  let cleaned = rawName.trim();
  if (cleaned.includes('@') && !cleaned.startsWith('@')) cleaned = cleaned.split('@')[0] ?? cleaned;
  cleaned = cleaned.replace(/^@+/, '').replace(/[,·|].*$/, '').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Member';
  const picked = parts.length >= 2 ? [parts[0], parts[parts.length - 1]] : [parts[0]];
  return picked
    .map((w) => (w === w.toLowerCase() || w === w.toUpperCase() ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w))
    .join(' ');
}

function parsePositiveId(val: unknown): number | null {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function pairIds(a: number, b: number): [number, number] {
  return a < b ? [a, b] : [b, a];
}

async function isBlockedBetween(userA: number, userB: number): Promise<boolean> {
  const [blockRow] = await db
    .select({ id: datingBlocks.id })
    .from(datingBlocks)
    .where(
      or(
        and(eq(datingBlocks.blockerUserId, userA), eq(datingBlocks.blockedUserId, userB)),
        and(eq(datingBlocks.blockerUserId, userB), eq(datingBlocks.blockedUserId, userA))
      )
    )
    .limit(1);
  return Boolean(blockRow);
}

export function registerChatRoutes(
  app: express.Express,
  deps: {
    requireUserAuth: express.RequestHandler;
  }
) {
  const chatWriteLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 120,
    keyPrefix: 'chat_write',
    message: 'Too many messages sent in a short time. Please pause briefly.',
    keyGenerator: (req) => {
      const authed = req as AuthedUserRequest;
      return authed.currentUser ? `u:${authed.currentUser.id}` : `ip:${getClientIp(req)}`;
    },
  });

  const chatTypingLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 90,
    keyPrefix: 'chat_typing',
    message: 'Too many typing events.',
    keyGenerator: (req) => {
      const authed = req as AuthedUserRequest;
      return authed.currentUser ? `u:${authed.currentUser.id}` : `ip:${getClientIp(req)}`;
    },
  });

  // Live typing indicator (zero DB writes, instant SSE relay to recipient only)
  app.post('/api/chat/typing', deps.requireUserAuth, chatTypingLimiter, async (req: AuthedUserRequest, res) => {
    const user = req.currentUser!;
    const recipientId = parsePositiveId(req.body?.recipientId);
    const isTyping = Boolean(req.body?.isTyping);
    if (!recipientId || recipientId === user.id) {
      res.status(400).json({ ok: false });
      return;
    }
    if (await isBlockedBetween(user.id, recipientId)) {
      res.status(403).json({ ok: false });
      return;
    }
    emitRealtimeEvent({
      type: 'chat:typing',
      targetUserIds: [recipientId],
      payload: {
        fromUserId: user.id,
        recipientId,
        isTyping,
      },
    });
    res.json({ ok: true });
  });

  // Live read receipt marker (marks incoming messages read & notifies sender immediately via SSE)
  app.post('/api/chat/read/:otherUserId', deps.requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const otherUserId = parsePositiveId(req.params.otherUserId);
      if (!otherUserId || otherUserId === user.id) {
        res.status(400).json({ ok: false });
        return;
      }
      const updated = await db
        .update(chatMessages)
        .set({ isRead: true })
        .where(
          and(
            eq(chatMessages.senderId, otherUserId),
            eq(chatMessages.recipientId, user.id),
            eq(chatMessages.isRead, false)
          )
        )
        .returning({ id: chatMessages.id, conversationId: chatMessages.conversationId });

      if (updated.length > 0) {
        emitRealtimeEvent({
          type: 'chat:read',
          targetUserIds: [otherUserId],
          payload: {
            readerId: user.id,
            senderId: otherUserId,
            conversationId: updated[0].conversationId,
            messageIds: updated.map((r) => r.id),
          },
        });
      }
      res.json({ ok: true, count: updated.length });
    } catch {
      res.status(500).json({ error: 'Failed to mark messages as read.' });
    }
  });

  app.get('/api/chat/unread-count', deps.requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const [row] = await db
        .select({ value: count() })
        .from(chatMessages)
        .where(and(eq(chatMessages.recipientId, user.id), eq(chatMessages.isRead, false)));
      res.json({ unreadCount: Number(row?.value ?? 0) });
    } catch {
      res.status(500).json({ error: 'Failed to load unread count.' });
    }
  });

  app.get('/api/chat/conversations', deps.requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const convRows = await db
        .select()
        .from(chatConversations)
        .where(or(eq(chatConversations.userOneId, user.id), eq(chatConversations.userTwoId, user.id)))
        .orderBy(desc(chatConversations.lastMessageAt))
        .limit(50);

      if (convRows.length === 0) {
        res.json({ conversations: [] });
        return;
      }

      const otherIds = Array.from(
        new Set(convRows.map((c) => (c.userOneId === user.id ? c.userTwoId : c.userOneId)))
      );

      const [otherUsers, unreadRows] = await Promise.all([
        db
          .select({
            id: users.id,
            fullName: users.fullName,
            avatar: users.avatar,
            city: users.city,
            country: users.country,
            preferredLanguage: users.preferredLanguage,
            isBlueVerified: isUserBlueVerifiedSql(),
          })
          .from(users)
          .where(inArray(users.id, otherIds)),
        db
          .select({
            conversationId: chatMessages.conversationId,
            value: count(),
          })
          .from(chatMessages)
          .where(and(eq(chatMessages.recipientId, user.id), eq(chatMessages.isRead, false)))
          .groupBy(chatMessages.conversationId),
      ]);

      const userMap = new Map(otherUsers.map((u) => [u.id, u]));
      const unreadMap = new Map(unreadRows.map((r) => [r.conversationId, Number(r.value)]));

      const conversations = convRows
        .map((c) => {
          const otherId = c.userOneId === user.id ? c.userTwoId : c.userOneId;
          const other = userMap.get(otherId);
          if (!other) return null;
          return {
            id: c.id,
            otherUser: {
              id: other.id,
              fullName: formatCleanDisplayName(other.fullName),
              avatar: other.avatar,
              city: other.city,
              country: other.country,
              preferredLanguage: other.preferredLanguage,
              isVerified: Boolean(other.isBlueVerified),
            },
            lastMessagePreview: c.lastMessagePreview,
            lastMessageAt: c.lastMessageAt.toISOString(),
            unreadCount: unreadMap.get(c.id) ?? 0,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      res.json({ conversations });
    } catch (err) {
      console.error('Load conversations error:', err);
      res.status(500).json({ error: 'Failed to load conversations.' });
    }
  });

  app.get('/api/chat/messages/:otherUserId', deps.requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const otherUserId = parsePositiveId(req.params.otherUserId);
      if (!otherUserId || otherUserId === user.id) {
        res.status(400).json({ error: 'Select a valid member to chat with.' });
        return;
      }

      const [otherUser] = await db
        .select({
          id: users.id,
          fullName: users.fullName,
          avatar: users.avatar,
          city: users.city,
          country: users.country,
          preferredLanguage: users.preferredLanguage,
          isBlueVerified: isUserBlueVerifiedSql(),
          accountStatus: users.accountStatus,
          accountApprovalStatus: users.accountApprovalStatus,
        })
        .from(users)
        .where(eq(users.id, otherUserId))
        .limit(1);

      if (!otherUser || !isUserAccountApproved(otherUser)) {
        res.status(404).json({ error: 'Member account not found or unavailable.' });
        return;
      }

      const [u1, u2] = pairIds(user.id, otherUserId);
      const [conv] = await db
        .select()
        .from(chatConversations)
        .where(and(eq(chatConversations.userOneId, u1), eq(chatConversations.userTwoId, u2)))
        .limit(1);

      if (!conv) {
        res.json({
          conversationId: null,
          otherUser: {
            id: otherUser.id,
            fullName: formatCleanDisplayName(otherUser.fullName),
            avatar: otherUser.avatar,
            city: otherUser.city,
            country: otherUser.country,
            preferredLanguage: otherUser.preferredLanguage,
            isVerified: Boolean(otherUser.isBlueVerified),
          },
          messages: [],
        });
        return;
      }

      const markedRead = await db
        .update(chatMessages)
        .set({ isRead: true })
        .where(
          and(
            eq(chatMessages.conversationId, conv.id),
            eq(chatMessages.recipientId, user.id),
            eq(chatMessages.isRead, false)
          )
        )
        .returning({ id: chatMessages.id });

      if (markedRead.length > 0) {
        emitRealtimeEvent({
          type: 'chat:read',
          targetUserIds: [otherUserId],
          payload: {
            readerId: user.id,
            senderId: otherUserId,
            conversationId: conv.id,
            messageIds: markedRead.map((r) => r.id),
          },
        });
      }

      const latestRows = await db
        .select()
        .from(chatMessages)
        .where(eq(chatMessages.conversationId, conv.id))
        .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
        .limit(150);
      const rows = latestRows.reverse();

      const viewerLang = normalizeLanguageCode(user.preferredLanguage);
      const messages = rows.map((m) => {
        const cachedTrans = m.translationsJson?.[viewerLang] ?? null;
        return {
          id: m.id,
          conversationId: m.conversationId,
          senderId: m.senderId,
          recipientId: m.recipientId,
          originalText: m.originalText,
          sourceLanguage: m.sourceLanguage,
          translatedText: m.sourceLanguage === viewerLang ? null : cachedTrans,
          targetLanguage: viewerLang,
          translationsJson: m.translationsJson ?? {},
          isRead: m.isRead,
          createdAt: m.createdAt.toISOString(),
        };
      });

      res.json({
        conversationId: conv.id,
        otherUser: {
          id: otherUser.id,
          fullName: formatCleanDisplayName(otherUser.fullName),
          avatar: otherUser.avatar,
          city: otherUser.city,
          country: otherUser.country,
          preferredLanguage: otherUser.preferredLanguage,
          isVerified: Boolean(otherUser.isBlueVerified),
        },
        messages,
      });
    } catch (err) {
      console.error('Load chat messages error:', err);
      res.status(500).json({ error: 'Failed to load messages.' });
    }
  });

  app.post('/api/chat/messages', deps.requireUserAuth, chatWriteLimiter, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const recipientId = parsePositiveId(req.body?.recipientId);
      const text = cleanText(req.body?.text, 2000);

      if (!recipientId || recipientId === user.id) {
        res.status(400).json({ error: 'Select a valid recipient.' });
        return;
      }
      if (!text) {
        res.status(400).json({ error: 'Message text cannot be empty.' });
        return;
      }

      const [recipient] = await db.select().from(users).where(eq(users.id, recipientId)).limit(1);
      if (!recipient || !isUserAccountApproved(recipient)) {
        res.status(404).json({ error: 'Recipient account is unavailable.' });
        return;
      }

      if (await isBlockedBetween(user.id, recipient.id)) {
        res.status(403).json({ error: 'You cannot message this user due to block settings.' });
        return;
      }

      const quotaCheck = await checkActionQuota(user, 'interaction');
      if (!quotaCheck.allowed) {
        res.status(429).json({ error: quotaCheck.error, quota: quotaCheck.quota });
        return;
      }

      const [u1, u2] = pairIds(user.id, recipient.id);
      const now = new Date();
      const sourceLang = normalizeLanguageCode(user.preferredLanguage);
      const recipientLang = normalizeLanguageCode(recipient.preferredLanguage);

      let [conv] = await db
        .select()
        .from(chatConversations)
        .where(and(eq(chatConversations.userOneId, u1), eq(chatConversations.userTwoId, u2)))
        .limit(1);

      const preview = text.length > 90 ? `${text.slice(0, 90)}...` : text;
      if (!conv) {
        const [insertedConv] = await db
          .insert(chatConversations)
          .values({
            userOneId: u1,
            userTwoId: u2,
            lastMessagePreview: preview,
            lastMessageAt: now,
          })
          .onConflictDoNothing()
          .returning();
        if (insertedConv) {
          conv = insertedConv;
        } else {
          const [refetched] = await db
            .select()
            .from(chatConversations)
            .where(and(eq(chatConversations.userOneId, u1), eq(chatConversations.userTwoId, u2)))
            .limit(1);
          conv = refetched;
          if (conv) {
            await db
              .update(chatConversations)
              .set({ lastMessagePreview: preview, lastMessageAt: now })
              .where(eq(chatConversations.id, conv.id));
          }
        }
      } else {
        await db
          .update(chatConversations)
          .set({ lastMessagePreview: preview, lastMessageAt: now })
          .where(eq(chatConversations.id, conv.id));
      }

      const senderDisplayName = formatCleanDisplayName(user.fullName);
      const clientTempId = cleanText(req.body?.clientTempId, 80) || null;

      // 1. Insert message IMMEDIATELY (no blocking on external AI translation!)
      const [created] = await db
        .insert(chatMessages)
        .values({
          conversationId: conv.id,
          senderId: user.id,
          recipientId: recipient.id,
          originalText: text,
          sourceLanguage: sourceLang,
          translationsJson: {},
          isRead: false,
        })
        .returning();

      const serializedMessage = {
        id: created.id,
        conversationId: created.conversationId,
        senderId: created.senderId,
        recipientId: created.recipientId,
        originalText: created.originalText,
        sourceLanguage: created.sourceLanguage,
        translatedText: null,
        targetLanguage: sourceLang,
        translationsJson: created.translationsJson,
        isRead: created.isRead,
        createdAt: created.createdAt.toISOString(),
        clientTempId,
      };

      // 2. Broadcast immediately via SSE for instant WhatsApp-speed delivery
      emitRealtimeEvent({
        type: 'chat:message',
        targetUserIds: [recipient.id, user.id],
        payload: {
          conversationId: conv.id,
          senderId: user.id,
          senderName: senderDisplayName,
          recipientId: recipient.id,
          preview,
          message: serializedMessage,
        },
      });

      // 3. Respond instantly to the sender
      res.status(201).json({
        message: serializedMessage,
      });

      // 4. Run notification + optional auto-translation asynchronously in background
      void notifyUser({
        userId: recipient.id,
        title: `New Message from ${senderDisplayName}`,
        message: text.slice(0, 120),
        category: 'chat',
      }).catch(() => {});

      if (recipient.autoTranslateChat && recipientLang !== sourceLang) {
        void (async () => {
          try {
            const config = await getPlatformConfig();
            if (!config.languages.translationEnabled) return;
            const translated = await translateTextWithGemini({
              text,
              targetLanguage: recipientLang,
              sourceLanguage: sourceLang,
            });
            const nextTranslations = { [recipientLang]: translated.translatedText };
            const detectedSource =
              translated.detectedSourceLanguage && translated.detectedSourceLanguage !== 'auto'
                ? (translated.detectedSourceLanguage as typeof sourceLang)
                : sourceLang;
            await db
              .update(chatMessages)
              .set({ translationsJson: nextTranslations, sourceLanguage: detectedSource })
              .where(eq(chatMessages.id, created.id));
            emitRealtimeEvent({
              type: 'chat:translated',
              targetUserIds: [recipient.id, user.id],
              payload: {
                messageId: created.id,
                conversationId: conv.id,
                targetLanguage: recipientLang,
                translatedText: translated.translatedText,
                sourceLanguage: detectedSource,
              },
            });
          } catch {
            // Non-blocking: original message is already delivered
          }
        })();
      }
    } catch (err) {
      console.error('Send chat message error:', err);
      res.status(500).json({ error: 'Failed to send message.' });
    }
  });

  app.post('/api/chat/messages/:messageId/translate', deps.requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const messageId = parsePositiveId(req.params.messageId);
      if (!messageId) {
        res.status(400).json({ error: 'Invalid message ID.' });
        return;
      }

      const [msg] = await db
        .select()
        .from(chatMessages)
        .where(eq(chatMessages.id, messageId))
        .limit(1);

      if (!msg || (msg.senderId !== user.id && msg.recipientId !== user.id)) {
        res.status(404).json({ error: 'Message not found.' });
        return;
      }

      const targetLang = normalizeLanguageCode(req.body?.targetLanguage || user.preferredLanguage);
      if (msg.translationsJson?.[targetLang]) {
        res.json({
          messageId: msg.id,
          translatedText: msg.translationsJson[targetLang],
          detectedSourceLanguage: msg.sourceLanguage,
          targetLanguage: targetLang,
          cached: true,
        });
        return;
      }

      const result = await translateTextWithGemini({
        text: msg.originalText,
        targetLanguage: targetLang,
        sourceLanguage: msg.sourceLanguage,
      });

      const updatedMap = { ...(msg.translationsJson ?? {}), [targetLang]: result.translatedText };
      await db
        .update(chatMessages)
        .set({ translationsJson: updatedMap })
        .where(eq(chatMessages.id, msg.id));

      res.json({
        messageId: msg.id,
        translatedText: result.translatedText,
        detectedSourceLanguage: result.detectedSourceLanguage,
        targetLanguage: targetLang,
        cached: result.cached,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Message translation failed.';
      const status = message.includes('GEMINI_API_KEY') || message.includes('disabled') ? 503 : 502;
      res.status(status).json({ error: message });
    }
  });

  app.patch('/api/chat/settings', deps.requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const autoTranslateChat =
        typeof req.body?.autoTranslateChat === 'boolean'
          ? req.body.autoTranslateChat
          : user.autoTranslateChat;

      const [updated] = await db
        .update(users)
        .set({ autoTranslateChat, updatedAt: new Date() })
        .where(eq(users.id, user.id))
        .returning();

      const { passwordHash: _omitted, ...safeUser } = updated;
      res.json({ user: safeUser });
    } catch {
      res.status(500).json({ error: 'Failed to update chat settings.' });
    }
  });
}

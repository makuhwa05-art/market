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

type DbUser = typeof users.$inferSelect;

interface AuthedUserRequest extends express.Request {
  currentUser?: DbUser;
}

function cleanText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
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
    maxRequests: 80,
    keyPrefix: 'chat_write',
    message: 'Too many messages sent in a short time. Please pause briefly.',
    keyGenerator: (req) => {
      const authed = req as AuthedUserRequest;
      return authed.currentUser ? `u:${authed.currentUser.id}` : `ip:${getClientIp(req)}`;
    },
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
            verificationStatus: users.verificationStatus,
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
              fullName: other.fullName,
              avatar: other.avatar,
              city: other.city,
              country: other.country,
              preferredLanguage: other.preferredLanguage,
              isVerified: other.verificationStatus === 'verified',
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
          verificationStatus: users.verificationStatus,
          accountStatus: users.accountStatus,
        })
        .from(users)
        .where(eq(users.id, otherUserId))
        .limit(1);

      if (!otherUser || otherUser.accountStatus !== 'active') {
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
            fullName: otherUser.fullName,
            avatar: otherUser.avatar,
            city: otherUser.city,
            country: otherUser.country,
            preferredLanguage: otherUser.preferredLanguage,
            isVerified: otherUser.verificationStatus === 'verified',
          },
          messages: [],
        });
        return;
      }

      await db
        .update(chatMessages)
        .set({ isRead: true })
        .where(
          and(
            eq(chatMessages.conversationId, conv.id),
            eq(chatMessages.recipientId, user.id),
            eq(chatMessages.isRead, false)
          )
        );

      const rows = await db
        .select()
        .from(chatMessages)
        .where(eq(chatMessages.conversationId, conv.id))
        .orderBy(chatMessages.createdAt)
        .limit(150);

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
          fullName: otherUser.fullName,
          avatar: otherUser.avatar,
          city: otherUser.city,
          country: otherUser.country,
          preferredLanguage: otherUser.preferredLanguage,
          isVerified: otherUser.verificationStatus === 'verified',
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
      if (!recipient || recipient.accountStatus !== 'active') {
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
        [conv] = await db
          .insert(chatConversations)
          .values({
            userOneId: u1,
            userTwoId: u2,
            lastMessagePreview: preview,
            lastMessageAt: now,
          })
          .returning();
      } else {
        await db
          .update(chatConversations)
          .set({ lastMessagePreview: preview, lastMessageAt: now })
          .where(eq(chatConversations.id, conv.id));
      }

      const translationsJson: Record<string, string> = {};
      let detectedSource = sourceLang;

      // Non-blocking / graceful auto-translation into recipient's preferred language if enabled
      const config = await getPlatformConfig();
      if (config.languages.translationEnabled && recipient.autoTranslateChat && recipientLang !== sourceLang) {
        try {
          const translated = await translateTextWithGemini({
            text,
            targetLanguage: recipientLang,
            sourceLanguage: sourceLang,
          });
          translationsJson[recipientLang] = translated.translatedText;
          if (translated.detectedSourceLanguage && translated.detectedSourceLanguage !== 'auto') {
            detectedSource = translated.detectedSourceLanguage as typeof sourceLang;
          }
        } catch {
          // Non-blocking: original message is ALWAYS preserved even if AI translation fails or key is unconfigured
        }
      }

      const [created] = await db
        .insert(chatMessages)
        .values({
          conversationId: conv.id,
          senderId: user.id,
          recipientId: recipient.id,
          originalText: text,
          sourceLanguage: detectedSource,
          translationsJson,
          isRead: false,
        })
        .returning();

      await notifyUser({
        userId: recipient.id,
        title: `New Message from ${user.fullName}`,
        message: text.slice(0, 120),
        category: 'chat',
      });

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
      };

      emitRealtimeEvent({
        type: 'chat:message',
        targetUserIds: [recipient.id, user.id],
        payload: {
          conversationId: conv.id,
          senderId: user.id,
          recipientId: recipient.id,
          preview,
          message: serializedMessage,
        },
      });

      res.status(201).json({
        message: serializedMessage,
      });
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

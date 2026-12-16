import crypto from 'node:crypto';
import express from 'express';
import { GoogleGenAI } from '@google/genai';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { translationCache } from '../src/db/schema.ts';
import { LANGUAGE_LABELS, normalizeLanguageCode } from '../src/i18n/translations.ts';
import { getPlatformConfig } from './limitsAndConfig.ts';
import { createRateLimiter, getClientIp } from './security.ts';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function shouldSkipTranslation(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  // Pure numbers, phone numbers, URLs, or reference codes like PAY-12345 / TOP-9988
  if (/^[\d\s+\-().$€£ZiG/:@]+$/i.test(trimmed)) return true;
  if (/^(https?:\/\/|wa\.me\/)\S+$/i.test(trimmed)) return true;
  if (/^(TOP|PAY|REF|EC|INV)-[A-Z0-9\-]{4,}$/i.test(trimmed)) return true;
  return false;
}

export async function translateTextWithGemini(params: {
  text: string;
  targetLanguage: string;
  sourceLanguage?: string;
}): Promise<{
  translatedText: string;
  detectedSourceLanguage: string;
  targetLanguage: string;
  cached: boolean;
}> {
  const config = await getPlatformConfig();
  if (!config.languages.translationEnabled) {
    throw new Error('Translation service is currently disabled by an administrator.');
  }

  const targetLang = normalizeLanguageCode(params.targetLanguage);
  if (!config.languages.supported.includes(targetLang)) {
    throw new Error(`Language "${targetLang}" is not currently enabled.`);
  }

  const cleanInput = params.text.trim().slice(0, 4000);
  if (shouldSkipTranslation(cleanInput)) {
    return {
      translatedText: cleanInput,
      detectedSourceLanguage: params.sourceLanguage || targetLang,
      targetLanguage: targetLang,
      cached: true,
    };
  }

  const cacheKey = crypto
    .createHash('sha256')
    .update(`${targetLang}::${cleanInput}`)
    .digest('hex');

  const [existing] = await db
    .select()
    .from(translationCache)
    .where(eq(translationCache.cacheKey, cacheKey))
    .limit(1);

  if (existing) {
    return {
      translatedText: existing.translatedText,
      detectedSourceLanguage: existing.sourceLanguage,
      targetLanguage: targetLang,
      cached: true,
    };
  }

  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('Live AI translation is unavailable because GEMINI_API_KEY is not configured.');
  }

  const targetLabel = LANGUAGE_LABELS[targetLang] || targetLang;
  const sourceHint =
    params.sourceLanguage && params.sourceLanguage !== 'auto'
      ? `The source text is likely in ${LANGUAGE_LABELS[params.sourceLanguage] || params.sourceLanguage}.`
      : 'Detect the source language automatically.';

  const prompt = [
    `Translate the user-generated content below into ${targetLabel} (language code: "${targetLang}").`,
    sourceHint,
    'Strict rules:',
    '- Preserve all emojis, line breaks, numbers, prices, currencies, dates, phone numbers, URLs, and proper names/brands unchanged.',
    '- Do NOT alter payment references, codes, or passwords.',
    '- Keep natural, clear conversational phrasing appropriate for Zimbabwean and international BLUEYAD users.',
    '- Respond ONLY with valid JSON: {"sourceLanguage":"<iso-2-letter-code>","translatedText":"<translated string>"}',
    '',
    'Text to translate:',
    cleanInput,
  ].join('\n');

  let textOut = '';
  const modelsToTry = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
  let lastErr: unknown = null;

  for (const model of modelsToTry) {
    try {
      const interaction = await ai.interactions.create({
        model,
        input: prompt,
        store: false,
      });
      const candidate = interaction.output_text?.trim() || '';
      if (candidate) {
        textOut = candidate;
        break;
      }
    } catch (err) {
      lastErr = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      if (!errMsg.includes('503') && !errMsg.toLowerCase().includes('high demand') && !errMsg.toLowerCase().includes('unavailable')) {
        throw err;
      }
    }
  }

  if (!textOut) {
    if (lastErr instanceof Error) {
      throw lastErr;
    }
    throw new Error('Translation provider returned an empty response.');
  }

  let detectedSource = params.sourceLanguage && params.sourceLanguage !== 'auto' ? params.sourceLanguage : 'auto';
  let translatedText = textOut;

  try {
    const cleanedJson = textOut
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = JSON.parse(cleanedJson) as { sourceLanguage?: string; translatedText?: string };
    if (typeof parsed.translatedText === 'string' && parsed.translatedText.trim()) {
      translatedText = parsed.translatedText.trim();
    }
    if (typeof parsed.sourceLanguage === 'string' && parsed.sourceLanguage.trim()) {
      detectedSource = parsed.sourceLanguage.trim().toLowerCase().slice(0, 10);
    }
  } catch {
    // If Gemini returned plain text instead of JSON, still use it cleanly
    translatedText = textOut;
  }

  await db
    .insert(translationCache)
    .values({
      cacheKey,
      sourceLanguage: detectedSource,
      targetLanguage: targetLang,
      translatedText,
    })
    .onConflictDoNothing();

  return {
    translatedText,
    detectedSourceLanguage: detectedSource,
    targetLanguage: targetLang,
    cached: false,
  };
}

export function registerTranslationRoutes(app: express.Express) {
  const translateLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 45,
    keyPrefix: 'translate_api',
    message: 'Translation rate limit reached briefly. Please try again in a few minutes.',
    keyGenerator: (req) => `ip:${getClientIp(req)}`,
  });

  app.post('/api/translate', translateLimiter, async (req, res) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      const targetLanguage = typeof req.body?.targetLanguage === 'string' ? req.body.targetLanguage : 'en';
      const sourceLanguage = typeof req.body?.sourceLanguage === 'string' ? req.body.sourceLanguage : 'auto';

      if (!text) {
        res.status(400).json({ error: 'Text to translate is required.' });
        return;
      }
      if (text.length > 4000) {
        res.status(400).json({ error: 'Text exceeds the 4,000 character translation limit.' });
        return;
      }

      const result = await translateTextWithGemini({ text, targetLanguage, sourceLanguage });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Translation failed.';
      const status =
        message.includes('GEMINI_API_KEY') ||
        message.includes('disabled') ||
        message.includes('503') ||
        message.toLowerCase().includes('high demand')
          ? 503
          : 502;
      res.status(status).json({ error: message });
    }
  });
}

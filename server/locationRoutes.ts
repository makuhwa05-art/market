import express from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { users } from '../src/db/schema.ts';
import {
  ALL_COUNTRIES,
  findProvinceByCity,
  getCitiesForProvince,
  mapCountryCodeToName,
} from '../src/data/locations.ts';
import { normalizeLanguageCode } from '../src/i18n/translations.ts';
import { getPlatformConfig } from './limitsAndConfig.ts';

type DbUser = typeof users.$inferSelect;

interface AuthedUserRequest extends express.Request {
  currentUser?: DbUser;
}

function cleanText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

export function registerLocationRoutes(
  app: express.Express,
  deps: {
    resolveUser: (req: express.Request) => Promise<DbUser | null>;
    requireUserAuth: express.RequestHandler;
  }
) {
  // Approximate country detection (never exposes private/network IP addresses, never overwrites manual choice)
  app.get('/api/location/detect', async (req, res) => {
    try {
      const [config, viewer] = await Promise.all([getPlatformConfig(), deps.resolveUser(req)]);

      if (viewer?.locationManuallySet) {
        res.json({
          autoDetectEnabled: config.location.autoDetectCountry,
          manuallySet: true,
          detectedCountry: viewer.country || config.location.defaultCountry,
          suggestedProvince: viewer.province || findProvinceByCity(viewer.country || 'Zimbabwe', viewer.city),
          suggestedCity: viewer.city || 'Harare',
          suggestedSuburb: viewer.suburb || '',
          approximate: false,
        });
        return;
      }

      let detectedCountry: string | null = null;
      if (config.location.autoDetectCountry) {
        const headerCode =
          (typeof req.headers['cf-ipcountry'] === 'string' && req.headers['cf-ipcountry']) ||
          (typeof req.headers['x-appengine-country'] === 'string' && req.headers['x-appengine-country']) ||
          (typeof req.headers['x-country-code'] === 'string' && req.headers['x-country-code']) ||
          '';

        if (headerCode && headerCode.toUpperCase() !== 'XX' && headerCode.toUpperCase() !== 'ZZ') {
          detectedCountry = mapCountryCodeToName(headerCode);
        }
      }

      const finalCountry = detectedCountry || config.location.defaultCountry || 'Zimbabwe';
      const defaultCities = getCitiesForProvince(finalCountry);
      const suggestedCity = defaultCities[0]?.name || (finalCountry === 'Zimbabwe' ? 'Harare' : '');
      const suggestedProvince = suggestedCity ? findProvinceByCity(finalCountry, suggestedCity) : '';

      res.json({
        autoDetectEnabled: config.location.autoDetectCountry,
        manuallySet: false,
        detectedCountry: finalCountry,
        suggestedProvince,
        suggestedCity,
        suggestedSuburb: '',
        approximate: true,
      });
    } catch {
      res.status(500).json({ error: 'Failed to determine location suggestion.' });
    }
  });

  app.put('/api/auth/location', deps.requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const countryRaw = cleanText(req.body?.country, 60) || user.country || 'Zimbabwe';
      const country =
        ALL_COUNTRIES.find((c) => c.toLowerCase() === countryRaw.toLowerCase()) || countryRaw;
      const city = cleanText(req.body?.city, 60) || user.city || 'Harare';
      const province = cleanText(req.body?.province, 60) || findProvinceByCity(country, city);
      const suburb = cleanText(req.body?.suburb, 80);

      const [updated] = await db
        .update(users)
        .set({
          country,
          province,
          city,
          suburb,
          locationManuallySet: true,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id))
        .returning();

      const { passwordHash: _omitted, ...safeUser } = updated;
      res.json({ user: safeUser });
    } catch {
      res.status(500).json({ error: 'Failed to save location settings.' });
    }
  });

  app.put('/api/auth/language', deps.requireUserAuth, async (req: AuthedUserRequest, res) => {
    try {
      const user = req.currentUser!;
      const config = await getPlatformConfig();
      const requestedLang = normalizeLanguageCode(cleanText(req.body?.preferredLanguage, 12));

      if (!config.languages.supported.includes(requestedLang)) {
        res.status(400).json({ error: `Language "${requestedLang}" is not enabled on this platform.` });
        return;
      }

      const autoTranslateChat =
        typeof req.body?.autoTranslateChat === 'boolean'
          ? req.body.autoTranslateChat
          : user.autoTranslateChat;

      const [updated] = await db
        .update(users)
        .set({
          preferredLanguage: requestedLang,
          autoTranslateChat,
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id))
        .returning();

      const { passwordHash: _omitted, ...safeUser } = updated;
      res.json({ user: safeUser });
    } catch {
      res.status(500).json({ error: 'Failed to save language preference.' });
    }
  });
}

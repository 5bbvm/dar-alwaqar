// The center's settings (T1.1): the phone and the group link that parents see. The phone is the
// center's, never a person's (D-069). Both may be empty.
import { z } from '@hono/zod-openapi';

/** International form, as stored: a plus sign and 8 to 15 digits. */
export const PHONE_PATTERN = /^\+[1-9][0-9]{7,14}$/;
export const LINK_MAX_LENGTH = 200;

/**
 * The phone without the spaces, hyphens and brackets people type, or null when it is not one. A
 * bracketed zero is the prefix for calls inside the country, never dialled after the country code: it
 * is refused, not guessed at.
 */
export function normalizePhone(text: string): string | null {
  if (/\(\s*0\s*\)/.test(text)) return null;
  const phone = text.replaceAll(/[\s()-]/g, '');
  return PHONE_PATTERN.test(phone) ? phone : null;
}

/**
 * The link as the URL parser writes it, or null when it is not a plain https address of a named host.
 * The parsed form is what is stored, so what an admin sees after saving is what a parent opens: a
 * look-alike host shows in its `xn--` form, and a name or password before the host is refused.
 */
export function normalizeLink(text: string): string | null {
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  const plain = url.protocol === 'https:' && url.username === '' && url.password === '';
  const namedHost = /\.[a-z][a-z0-9-]*$/.test(url.hostname);
  return plain && namedHost && url.href.length <= LINK_MAX_LENGTH ? url.href : null;
}

const parsed = (normalize: (text: string) => string | null) =>
  z
    .string()
    .max(LINK_MAX_LENGTH)
    .transform((text, context) => {
      const value = normalize(text);
      if (value !== null) return value;
      context.addIssue({ code: 'custom' });
      return z.NEVER;
    })
    .nullable()
    // A transform hides the type from the contract, the null included.
    .openapi({ type: ['string', 'null'], maxLength: LINK_MAX_LENGTH });

export const CenterSettingsSchema = z
  .object({
    contactPhone: z.string().nullable(),
    groupLink: z.string().nullable(),
    /** 0 until the settings are first saved. An update names the version it was made from. */
    version: z.number().int().min(0),
  })
  .openapi('CenterSettings');
export type CenterSettings = z.infer<typeof CenterSettingsSchema>;

export const UpdateSettingsRequestSchema = z
  .strictObject({
    contactPhone: parsed(normalizePhone),
    groupLink: parsed(normalizeLink),
    version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  })
  .openapi('UpdateCenterSettingsRequest');
export type SettingsUpdate = z.output<typeof UpdateSettingsRequestSchema>;

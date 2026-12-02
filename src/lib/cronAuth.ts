import { timingSafeEqual } from "crypto";

/**
 * Whether a request carries the cron secret, as Vercel's cron sends it:
 * `Authorization: Bearer <CRON_SECRET>`. Never true when the secret is not
 * set. Compared in constant time.
 */
export function cronAuthorized(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  const given = Buffer.from(header);
  const wanted = Buffer.from(`Bearer ${secret}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

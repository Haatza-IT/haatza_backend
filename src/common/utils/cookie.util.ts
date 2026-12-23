import type { Response } from 'express';

export const REFRESH_TOKEN_TTL_SECONDS = 180 * 24 * 60 * 60; // 180 days (15,552,000 seconds)
export const REFRESH_TOKEN_TTL_MS = REFRESH_TOKEN_TTL_SECONDS * 1000; // 180 days in ms (15,552,000,000 ms)

export const CUSTOMER_REFRESH_COOKIE = 'refreshToken';
export const EXPERT_REFRESH_COOKIE = 'expertRefreshToken';
export const SELLER_REFRESH_COOKIE = 'sellerRefreshToken';

/**
 * Parses HTTP cookie header into key-value pairs.
 * Safely handles malformed cookie encoding without crashing the request.
 */
export function parseCookies(cookieHeader?: string): Record<string, string> {
  if (!cookieHeader) return {};
  const cookies: Record<string, string> = {};
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx > 0) {
      const key = pair.substring(0, idx).trim();
      const val = pair.substring(idx + 1).trim();
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        // Fallback safely to raw unescaped value if malformed
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

/**
 * Resolves SameSite and Secure settings for refresh-token cookies.
 *
 * For cross-site frontend applications (e.g. frontend on vercel.app/haatza.com and
 * backend on onrender.com), browsers require sameSite: 'none' and secure: true.
 * In local development without HTTPS, sameSite: 'lax' and secure: false is used.
 */
function resolveCookieOptions(): { sameSite: 'strict' | 'lax' | 'none'; secure: boolean } {
  const isProduction = process.env.NODE_ENV === 'production';
  const configuredSameSite = process.env.COOKIE_SAME_SITE?.toLowerCase();

  const sameSite: 'strict' | 'lax' | 'none' =
    configuredSameSite === 'strict' || configuredSameSite === 'lax' || configuredSameSite === 'none'
      ? configuredSameSite
      : isProduction
        ? 'none'
        : 'lax';

  const secure =
    process.env.COOKIE_SECURE !== undefined
      ? process.env.COOKIE_SECURE === 'true'
      : sameSite === 'none' || isProduction;

  return { sameSite, secure };
}

/**
 * Sets HttpOnly, Secure, SameSite refresh token cookie.
 * Defaults to 180 days (sliding expiration resets maxAgeMs to 180 days on each successful refresh).
 * Defaults to the customer `refreshToken` cookie; pass app-specific name for expert/seller isolation.
 */
export function setRefreshTokenCookie(
  res: Response,
  token: string,
  maxAgeMs?: number,
  cookieName: string = CUSTOMER_REFRESH_COOKIE,
): void {
  const { sameSite, secure } = resolveCookieOptions();
  const resolvedMaxAge =
    maxAgeMs !== undefined && Number.isFinite(maxAgeMs)
      ? Math.max(0, Math.floor(maxAgeMs))
      : REFRESH_TOKEN_TTL_MS;

  res.cookie(cookieName, token, {
    httpOnly: true,
    secure,
    sameSite,
    path: '/',
    maxAge: resolvedMaxAge,
  });
}

/**
 * Clears the refresh token cookie upon logout or revocation.
 * Defaults to the customer `refreshToken` cookie; pass app-specific name for expert/seller isolation.
 */
export function clearRefreshTokenCookie(
  res: Response,
  cookieName: string = CUSTOMER_REFRESH_COOKIE,
): void {
  const { sameSite, secure } = resolveCookieOptions();

  res.clearCookie(cookieName, {
    httpOnly: true,
    secure,
    sameSite,
    path: '/',
  });
}

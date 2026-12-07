import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { Request } from 'express';
import * as crypto from 'crypto';

export interface AuthenticatedAdminRequest extends Request {
  adminEmail?: string;
  user?: {
    sub?: string;
    email: string;
    role?: string;
  };
}

/**
 * Timing-safe string comparison to protect against timing side-channel attacks.
 */
function timingSafeCompare(supplied: string, expected: string): boolean {
  if (typeof supplied !== 'string' || typeof expected !== 'string') {
    return false;
  }
  const hashA = crypto.createHash('sha256').update(supplied).digest();
  const hashB = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Base64URL decode helper for verifying HS256 JWT tokens.
 */
function base64UrlDecode(str: string): string {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  return Buffer.from(base64, 'base64').toString('utf8');
}

/**
 * Verifies an HS256 JWT and returns its payload if valid; returns null if token is not a JWT.
 */
function tryVerifyAdminJwt(token: string): { sub?: string; email?: string; role?: string } | null {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }

  const secret =
    (process.env.JWT_SECRET && process.env.JWT_SECRET.trim()) ||
    'haatza_default_secure_jwt_secret_key_2026';

  const [header, payload, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  if (!timingSafeCompare(signature, expectedSig)) {
    throw new ForbiddenException({
      success: false,
      message: 'Forbidden: Invalid admin token signature',
      errors: [],
    });
  }

  let decoded: { sub?: string; email?: string; role?: string; exp?: number };
  try {
    decoded = JSON.parse(base64UrlDecode(payload));
  } catch {
    throw new ForbiddenException({
      success: false,
      message: 'Forbidden: Malformed admin token payload',
      errors: [],
    });
  }

  const now = Math.floor(Date.now() / 1000);
  if (decoded.exp && decoded.exp < now) {
    throw new UnauthorizedException({
      success: false,
      message: 'Authentication failed: Admin token has expired',
      errors: [],
    });
  }

  if (decoded.role && decoded.role.toLowerCase() === 'member') {
    throw new ForbiddenException({
      success: false,
      message: 'Forbidden: Insufficient permissions',
      errors: [],
    });
  }

  return decoded;
}

/**
 * Extracts a clean admin email from optional x-admin-email header.
 */
function extractHeaderEmail(req: Request): string | undefined {
  const raw = req.headers['x-admin-email'];
  if (!raw) return undefined;
  const val = Array.isArray(raw) ? raw[0] : String(raw);
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * NestJS Guard that secures administrative endpoints.
 * Supports:
 * - `x-admin-key: <ADMIN_API_KEY>` (optionally paired with `x-admin-email` or Bearer admin JWT)
 * - `Authorization: Bearer <ADMIN_API_KEY>`
 * - `Authorization: Bearer <admin-jwt>` (HMAC-SHA256 JWT with non-member role)
 *
 * Sets `request.adminEmail` from JWT email (if present), else `x-admin-email` header, else `'ADMIN'`.
 */
@Injectable()
export class AdminAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedAdminRequest>();
    const adminKeyHeader = request.headers['x-admin-key'];
    const authHeader = request.headers['authorization'];

    let suppliedKey: string | null = null;
    let bearerToken: string | null = null;

    if (adminKeyHeader) {
      suppliedKey = Array.isArray(adminKeyHeader)
        ? adminKeyHeader[0].trim()
        : String(adminKeyHeader).trim();
    }

    if (authHeader) {
      const authStr = Array.isArray(authHeader) ? authHeader[0].trim() : String(authHeader).trim();
      bearerToken = authStr.startsWith('Bearer ') ? authStr.substring(7).trim() : authStr;
      if (!suppliedKey && bearerToken && bearerToken.split('.').length !== 3) {
        suppliedKey = bearerToken;
      }
    }

    // Path 1: Authenticate via Admin JWT in Authorization Bearer header (no API key required)
    if (!suppliedKey && bearerToken && bearerToken.split('.').length === 3) {
      const jwtPayload = tryVerifyAdminJwt(bearerToken);
      if (!jwtPayload || !jwtPayload.email || !jwtPayload.email.trim()) {
        throw new ForbiddenException({
          success: false,
          message: 'Forbidden: Admin token missing email claim',
          errors: [],
        });
      }
      const email = jwtPayload.email.trim();
      request.user = { sub: jwtPayload.sub, email, role: jwtPayload.role };
      request.adminEmail = email;
      return true;
    }

    // 1. Missing Key Check (401 Unauthorized)
    if (!suppliedKey || suppliedKey.length === 0) {
      throw new UnauthorizedException({
        success: false,
        message: 'Authentication required: Admin API key is missing. Provide x-admin-key or Authorization Bearer header.',
        errors: [],
      });
    }

    const expectedSecret = process.env.ADMIN_API_KEY;

    // 2. Secure Configuration Check: fail closed if server has no key configured
    if (!expectedSecret || expectedSecret.trim().length === 0) {
      throw new UnauthorizedException({
        success: false,
        message: 'Authentication failed: Server administrator authentication is not configured.',
        errors: [],
      });
    }

    // 3. Timing-Safe Key Verification (403 Forbidden on mismatch)
    if (!timingSafeCompare(suppliedKey, expectedSecret.trim())) {
      throw new ForbiddenException({
        success: false,
        message: 'Forbidden: Insufficient permissions',
        errors: [],
      });
    }

    // Resolve admin email if an admin JWT was also sent alongside x-admin-key, else x-admin-email, else 'ADMIN'
    let resolvedEmail: string | undefined;
    if (bearerToken && bearerToken.split('.').length === 3) {
      try {
        const jwtPayload = tryVerifyAdminJwt(bearerToken);
        if (jwtPayload?.email?.trim()) {
          resolvedEmail = jwtPayload.email.trim();
          request.user = {
            sub: jwtPayload.sub,
            email: resolvedEmail,
            role: jwtPayload.role,
          };
        }
      } catch {
        // Ignore optional Bearer JWT errors when x-admin-key already authenticated
      }
    }

    request.adminEmail = resolvedEmail || extractHeaderEmail(request) || 'ADMIN';
    return true;
  }
}

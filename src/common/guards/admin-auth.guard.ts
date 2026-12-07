import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Inject,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { Request } from 'express';
import * as crypto from 'crypto';
import { PrismaService } from '../../database/prisma.service';
import { AuthService } from '../../modules/auth/auth.service';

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
 * Checks whether x-admin-key authentication is enabled (defaults to true unless ADMIN_KEY_ENABLED='false').
 */
function isAdminKeyEnabled(): boolean {
  const raw = process.env.ADMIN_KEY_ENABLED;
  if (raw === undefined || raw === null) return true;
  return raw.trim().toLowerCase() !== 'false';
}

/**
 * NestJS Guard that secures administrative endpoints.
 * Supports:
 * 1. `Authorization: Bearer <jwt>`:
 *    - Verifies signature & expiry via `AuthService.verifyAccessToken`.
 *    - Accepts non-'member' roles, or for 'member' tokens verifies `isHaatzaEmployee = true` and `status = true` in `user_masters`.
 *    - Sets `req.adminEmail` and `req.user.email` from token email.
 * 2. `x-admin-key: <ADMIN_API_KEY>` (or `Authorization: Bearer <ADMIN_API_KEY>`) when `ADMIN_KEY_ENABLED !== 'false'`:
 *    - Sets `req.adminEmail` from `x-admin-email` header or `'ADMIN'`.
 */
@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(AuthService)
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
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

    // Path 1: Authenticate via Bearer JWT when no x-admin-key is supplied
    if (!suppliedKey && bearerToken && bearerToken.split('.').length === 3) {
      const payload = this.authService.verifyAccessToken(bearerToken);
      const email = typeof payload.email === 'string' ? payload.email.trim() : '';

      if (!email) {
        throw new ForbiddenException({
          success: false,
          message: 'Forbidden: Token missing email claim',
          errors: [],
        });
      }

      const roleLower = typeof payload.role === 'string' ? payload.role.trim().toLowerCase() : '';

      // If token carries an explicit non-member role claim, accept as before
      if (roleLower && roleLower !== 'member') {
        request.user = { sub: payload.sub, email, role: payload.role };
        request.adminEmail = email;
        return true;
      }

      // Member-role token: look up user in user_masters and require active Haatza employee
      if (!payload.sub || typeof payload.sub !== 'string') {
        throw new ForbiddenException({
          success: false,
          message: 'Forbidden: Insufficient permissions',
          errors: [],
        });
      }

      const user = await this.prisma.userMaster.findUnique({
        where: { userId: payload.sub },
        select: {
          userId: true,
          isHaatzaEmployee: true,
          status: true,
        },
      });

      if (!user || !user.isHaatzaEmployee || !user.status) {
        throw new ForbiddenException({
          success: false,
          message: 'Forbidden: Insufficient permissions',
          errors: [],
        });
      }

      request.user = { sub: payload.sub, email, role: payload.role };
      request.adminEmail = email;
      return true;
    }

    // 1. Missing Credentials Check (401 Unauthorized)
    if (!suppliedKey || suppliedKey.length === 0) {
      throw new UnauthorizedException({
        success: false,
        message: 'Authentication required: Provide Authorization Bearer token or x-admin-key header.',
        errors: [],
      });
    }

    // 2. ADMIN_KEY_ENABLED flag Check (401 Unauthorized when explicitly disabled)
    if (!isAdminKeyEnabled()) {
      throw new UnauthorizedException({
        success: false,
        message: 'Authentication failed: Admin API key authentication is disabled.',
        errors: [],
      });
    }

    const expectedSecret = process.env.ADMIN_API_KEY;

    // 3. Secure Configuration Check: fail closed if server has no key configured
    if (!expectedSecret || expectedSecret.trim().length === 0) {
      throw new UnauthorizedException({
        success: false,
        message: 'Authentication failed: Server administrator authentication is not configured.',
        errors: [],
      });
    }

    // 4. Timing-Safe Key Verification (403 Forbidden on mismatch)
    if (!timingSafeCompare(suppliedKey, expectedSecret.trim())) {
      throw new ForbiddenException({
        success: false,
        message: 'Forbidden: Insufficient permissions',
        errors: [],
      });
    }

    // Resolve admin email from optional JWT, else x-admin-email header, else 'ADMIN'
    let resolvedEmail: string | undefined;
    if (bearerToken && bearerToken.split('.').length === 3) {
      try {
        const jwtPayload = this.authService.verifyAccessToken(bearerToken);
        if (jwtPayload?.email?.trim()) {
          resolvedEmail = jwtPayload.email.trim();
          request.user = {
            sub: jwtPayload.sub,
            email: resolvedEmail,
            role: jwtPayload.role,
          };
        }
      } catch {
        // Ignore optional JWT errors when x-admin-key already authenticated
      }
    }

    request.adminEmail = resolvedEmail || extractHeaderEmail(request) || 'ADMIN';
    return true;
  }
}

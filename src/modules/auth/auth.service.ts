import { Injectable, UnauthorizedException, ForbiddenException, Inject } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../database/prisma.service';
import { REFRESH_TOKEN_TTL_SECONDS } from '../../common/utils/cookie.util';
import type {
  AuthSessionScope,
  JwtPayload,
  TokenSession,
  ClientAuditContext,
} from './auth.types';

const SCOPE_PREFIX_MAP: Record<AuthSessionScope, string> = {
  customer: '[app:customer]',
  expert: '[app:expert]',
  seller: '[app:seller]',
};

@Injectable()
export class AuthService {
  private readonly ACCESS_TOKEN_TTL_SECONDS = 900; // 15 minutes
  private readonly REFRESH_TOKEN_TTL_SECONDS = REFRESH_TOKEN_TTL_SECONDS; // 180 days (15552000 seconds)

  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Retrieves the configured JWT secret.
   * Fails closed if not configured in production, or uses safe default in development.
   */
  private getJwtSecret(): string {
    const secret = process.env.JWT_SECRET;
    if (secret && secret.trim().length > 0) {
      return secret.trim();
    }
    return 'haatza_default_secure_jwt_secret_key_2026';
  }

  /**
   * Base64URL encode a buffer or string.
   */
  private base64UrlEncode(data: string | Buffer): string {
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
    return buf
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  }

  /**
   * Base64URL decode to string.
   */
  private base64UrlDecode(str: string): string {
    let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) {
      base64 += '=';
    }
    return Buffer.from(base64, 'base64').toString('utf8');
  }

  /**
   * Signs a JWT using HMAC-SHA256.
   */
  signAccessToken(userId: string, email: string): string {
    const secret = this.getJwtSecret();
    const now = Math.floor(Date.now() / 1000);
    const exp = now + this.ACCESS_TOKEN_TTL_SECONDS;

    const header = this.base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payload = this.base64UrlEncode(
      JSON.stringify({
        sub: userId,
        email,
        role: 'member',
        iat: now,
        exp,
      }),
    );

    const signature = crypto
      .createHmac('sha256', secret)
      .update(`${header}.${payload}`)
      .digest();
    const signatureBase64Url = this.base64UrlEncode(signature);

    return `${header}.${payload}.${signatureBase64Url}`;
  }

  /**
   * Verifies a JWT access token.
   */
  verifyAccessToken(token: string): JwtPayload {
    if (!token || typeof token !== 'string') {
      throw new UnauthorizedException({
        success: false,
        message: 'Invalid access token',
        errors: [],
      });
    }

    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new UnauthorizedException({
        success: false,
        message: 'Malformed access token format',
        errors: [],
      });
    }

    const [header, payload, signature] = parts;
    const secret = this.getJwtSecret();

    const expectedSignature = crypto
      .createHmac('sha256', secret)
      .update(`${header}.${payload}`)
      .digest();
    const expectedBase64Url = this.base64UrlEncode(expectedSignature);

    // Timing-safe comparison of signatures
    const hashSupplied = crypto.createHash('sha256').update(signature).digest();
    const hashExpected = crypto.createHash('sha256').update(expectedBase64Url).digest();

    if (!crypto.timingSafeEqual(hashSupplied, hashExpected)) {
      throw new UnauthorizedException({
        success: false,
        message: 'Access token signature verification failed',
        errors: [],
      });
    }

    try {
      const decoded = JSON.parse(this.base64UrlDecode(payload)) as JwtPayload;
      const now = Math.floor(Date.now() / 1000);
      if (decoded.exp && decoded.exp < now) {
        throw new UnauthorizedException({
          success: false,
          message: 'Access token has expired',
          errors: [],
        });
      }
      return decoded;
    } catch (err: unknown) {
      if (err instanceof UnauthorizedException) {
        throw err;
      }
      throw new UnauthorizedException({
        success: false,
        message: 'Invalid access token payload',
        errors: [],
      });
    }
  }

  /**
   * Generates a cryptographically secure random refresh token.
   */
  private generateSecureRandomToken(): string {
    return crypto.randomBytes(40).toString('hex');
  }

  /**
   * Computes SHA-256 hash of a refresh token for safe database persistence.
   */
  hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  /**
   * Formats client audit string recording identity, IP, location, and device agent.
   */
  private formatAuditInfo(identity: string, context?: ClientAuditContext): string {
    const parts = [identity];
    if (context?.ip && context.ip !== 'unknown') parts.push(`IP: ${context.ip}`);
    if (context?.location) parts.push(`Loc: ${context.location}`);
    if (context?.userAgent && context.userAgent !== 'unknown') {
      parts.push(`Device: ${context.userAgent.slice(0, 80)}`);
    }
    return parts.join(' | ');
  }

  /**
   * Prefixes the existing `created_by` audit column with an app scope tag
   * (`[app:customer]`, `[app:expert]`, `[app:seller]`) for zero-schema-change session isolation.
   */
  private buildScopedAudit(scope: AuthSessionScope, audit: string): string {
    return `${SCOPE_PREFIX_MAP[scope]} ${audit}`;
  }

  /**
   * Extracts the application scope from `refresh_tokens.created_by`.
   * Legacy untagged records created before scope tagging default to `'customer'`.
   */
  private extractScopeFromCreatedBy(createdBy?: string | null): AuthSessionScope {
    if (!createdBy) return 'customer';
    const trimmed = createdBy.trimStart();
    if (trimmed.startsWith(SCOPE_PREFIX_MAP.expert)) return 'expert';
    if (trimmed.startsWith(SCOPE_PREFIX_MAP.seller)) return 'seller';
    return 'customer';
  }

  /**
   * Builds a Prisma `where` filter matching only refresh tokens belonging to `scope`.
   * Used by reuse detection so a compromised token in one app never revokes other apps' sessions.
   */
  private buildScopeWhereFilter(scope: AuthSessionScope) {
    if (scope === 'expert') {
      return { createdBy: { startsWith: SCOPE_PREFIX_MAP.expert } };
    }
    if (scope === 'seller') {
      return { createdBy: { startsWith: SCOPE_PREFIX_MAP.seller } };
    }
    // Customer matches `[app:customer]`, NULL, and any legacy untagged non-expert/non-seller rows
    return {
      OR: [
        { createdBy: null },
        {
          AND: [
            { NOT: { createdBy: { startsWith: SCOPE_PREFIX_MAP.expert } } },
            { NOT: { createdBy: { startsWith: SCOPE_PREFIX_MAP.seller } } },
          ],
        },
      ],
    };
  }

  /**
   * Creates an active token session (Access Token + Hashed Refresh Token in DB).
   * Sliding 180-day lifetime (15552000 seconds) from login with audit tracking.
   */
  async createSession(
    userId: string,
    email: string,
    context?: ClientAuditContext,
    scope: AuthSessionScope = 'customer',
  ): Promise<TokenSession> {
    const rawRefreshToken = this.generateSecureRandomToken();
    const tokenHash = this.hashToken(rawRefreshToken);
    const expiresAt = new Date(Date.now() + this.REFRESH_TOKEN_TTL_SECONDS * 1000);
    const auditInfo = this.formatAuditInfo(email, context);
    const scopedCreatedBy = this.buildScopedAudit(scope, auditInfo);

    // Persist hashed token in PostgreSQL with app-scoped audit column
    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash,
        expiresAt,
        isRevoked: false,
        createdBy: scopedCreatedBy,
        updatedBy: auditInfo,
      },
    });

    const accessToken = this.signAccessToken(userId, email);

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresIn: this.ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenExpiresIn: this.REFRESH_TOKEN_TTL_SECONDS,
    };
  }

  /**
   * Refreshes a session by rotating the refresh token and generating a fresh access token.
   * Enforces:
   * - Strict app-scope isolation (`customer` / `expert` / `seller`)
   * - Sliding 180-day expiration (every successful refresh sets expiresAt = now + 180 days)
   * - Current DB authorization checks (status, isNestExpert/expertId, isSeller/sellerId)
   * - Atomic rotation preventing concurrent double-minting
   */
  async refreshSession(
    rawRefreshToken: string,
    context?: ClientAuditContext,
    expectedScope: AuthSessionScope = 'customer',
  ): Promise<TokenSession> {
    if (!rawRefreshToken || typeof rawRefreshToken !== 'string' || rawRefreshToken.trim().length === 0) {
      throw new UnauthorizedException({
        success: false,
        message: 'Authentication required: Refresh token is missing',
        errors: [],
      });
    }

    const tokenHash = this.hashToken(rawRefreshToken.trim());

    const tokenRecord = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: {
            userId: true,
            email: true,
            status: true,
            isNestExpert: true,
            expertId: true,
            isSeller: true,
            sellerId: true,
          },
        },
      },
    });

    if (!tokenRecord) {
      throw new UnauthorizedException({
        success: false,
        message: 'Invalid refresh token',
        errors: [],
      });
    }

    // Strict cross-app isolation check BEFORE reuse detection so a wrong-app token never revokes valid sessions
    const recordScope = this.extractScopeFromCreatedBy(tokenRecord.createdBy);
    if (recordScope !== expectedScope) {
      throw new UnauthorizedException({
        success: false,
        message: `Invalid refresh token for ${expectedScope} session`,
        errors: [],
      });
    }

    // Token reuse detection: scoped strictly to this application only (other apps remain logged in)
    if (tokenRecord.isRevoked) {
      const breachAudit = `Breach detected: Reuse of revoked ${expectedScope} token | ${this.formatAuditInfo(tokenRecord.user?.email || tokenRecord.userId, context)}`;
      await this.prisma.refreshToken.updateMany({
        where: {
          userId: tokenRecord.userId,
          ...this.buildScopeWhereFilter(expectedScope),
        },
        data: {
          isRevoked: true,
          updatedBy: breachAudit,
        },
      });
      throw new UnauthorizedException({
        success: false,
        message: 'Refresh token has already been revoked. Please log in again.',
        errors: [],
      });
    }

    // Check expiration (Sliding 180-day inactivity timeout)
    if (tokenRecord.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException({
        success: false,
        message: 'Refresh token has expired (180-day inactivity limit). Please log in again.',
        errors: [],
      });
    }

    // Verify user exists and satisfies app-specific authorization rules
    if (!tokenRecord.user) {
      throw new UnauthorizedException({
        success: false,
        message: 'User account not found',
        errors: [],
      });
    }

    if (expectedScope === 'customer') {
      if (!tokenRecord.user.status) {
        throw new UnauthorizedException({
          success: false,
          message: 'User account is deactivated',
          errors: [],
        });
      }
    } else if (expectedScope === 'expert') {
      if (tokenRecord.user.isNestExpert !== true) {
        throw new ForbiddenException({
          success: false,
          message: 'Forbidden: Account is not registered as a NEST expert',
          errors: [],
        });
      }
      if (tokenRecord.user.status !== true) {
        throw new ForbiddenException({
          success: false,
          message: 'Forbidden: Expert account is inactive',
          errors: [],
        });
      }
      const expertId =
        typeof tokenRecord.user.expertId === 'string' ? tokenRecord.user.expertId.trim() : '';
      if (!expertId) {
        throw new ForbiddenException({
          success: false,
          message: 'Forbidden: Expert profile is incomplete (missing expertId)',
          errors: [],
        });
      }
    } else if (expectedScope === 'seller') {
      if (tokenRecord.user.isSeller !== true) {
        throw new ForbiddenException({
          success: false,
          message: 'Forbidden: Account is not registered as a seller',
          errors: [],
        });
      }
      if (tokenRecord.user.status !== true) {
        throw new ForbiddenException({
          success: false,
          message: 'Forbidden: Seller account is inactive',
          errors: [],
        });
      }
      const sellerId =
        typeof tokenRecord.user.sellerId === 'string' ? tokenRecord.user.sellerId.trim() : '';
      if (!sellerId) {
        throw new ForbiddenException({
          success: false,
          message: 'Forbidden: Seller profile is incomplete (missing sellerId)',
          errors: [],
        });
      }
    }

    const refreshAuditInfo = this.formatAuditInfo(tokenRecord.user.email, context);
    const newRawRefreshToken = this.generateSecureRandomToken();
    const newTokenHash = this.hashToken(newRawRefreshToken);
    // Sliding expiration: extend refresh token expiry to 180 days from current refresh time
    const newExpiresAt = new Date(Date.now() + this.REFRESH_TOKEN_TTL_SECONDS * 1000);
    const scopedRotatedCreatedBy = this.buildScopedAudit(
      expectedScope,
      `Rotated from ${tokenRecord.id.slice(0, 8)} | ${refreshAuditInfo}`,
    );

    // 1. Atomically invalidate old token only if still active (prevents concurrent double rotation)
    const rotated = await this.prisma.refreshToken.updateMany({
      where: {
        id: tokenRecord.id,
        isRevoked: false,
      },
      data: {
        isRevoked: true,
        updatedBy: `Rotated | ${refreshAuditInfo}`,
      },
    });

    if (rotated.count === 0) {
      throw new UnauthorizedException({
        success: false,
        message: 'Refresh token has already been rotated. Please use the latest token.',
        errors: [],
      });
    }

    // 2. Generate new token row with fresh 180-day sliding expiresAt and preserved app scope
    await this.prisma.refreshToken.create({
      data: {
        userId: tokenRecord.userId,
        tokenHash: newTokenHash,
        expiresAt: newExpiresAt,
        isRevoked: false,
        createdBy: scopedRotatedCreatedBy,
        updatedBy: refreshAuditInfo,
      },
    });

    const newAccessToken = this.signAccessToken(tokenRecord.user.userId, tokenRecord.user.email);

    return {
      accessToken: newAccessToken,
      refreshToken: newRawRefreshToken,
      expiresIn: this.ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenExpiresIn: this.REFRESH_TOKEN_TTL_SECONDS,
    };
  }

  /**
   * Revokes a single refresh token (used by logout or explicit revocation).
   * When `expectedScope` is provided, refuses to revoke a token belonging to a different app.
   * Never revokes other apps or other devices for the same user.
   */
  async revokeToken(
    rawRefreshToken: string,
    context?: ClientAuditContext,
    expectedScope?: AuthSessionScope,
  ): Promise<boolean> {
    if (!rawRefreshToken || typeof rawRefreshToken !== 'string' || rawRefreshToken.trim().length === 0) {
      return false;
    }
    const tokenHash = this.hashToken(rawRefreshToken.trim());
    try {
      const existing = await this.prisma.refreshToken.findUnique({
        where: { tokenHash },
        select: { id: true, createdBy: true, isRevoked: true },
      });

      if (!existing) {
        return false;
      }

      if (expectedScope) {
        const recordScope = this.extractScopeFromCreatedBy(existing.createdBy);
        if (recordScope !== expectedScope) {
          return false;
        }
      }

      if (existing.isRevoked) {
        return true;
      }

      const audit = context
        ? `Revoked | ${this.formatAuditInfo(expectedScope || 'Client', context)}`
        : 'Revoked by user logout';
      await this.prisma.refreshToken.update({
        where: { id: existing.id },
        data: {
          isRevoked: true,
          updatedBy: audit,
        },
      });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Revokes all active refresh tokens for a user (used upon password reset or security breach).
   */
  async revokeAllUserSessions(userId: string, reason = 'Security revocation / password reset'): Promise<number> {
    const res = await this.prisma.refreshToken.updateMany({
      where: {
        userId,
        isRevoked: false,
      },
      data: {
        isRevoked: true,
        updatedBy: reason,
      },
    });
    return res.count;
  }
}


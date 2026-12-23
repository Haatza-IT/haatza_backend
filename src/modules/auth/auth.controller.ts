import { Controller, Post, Req, Res, HttpCode, HttpStatus, Inject } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import {
  CUSTOMER_REFRESH_COOKIE,
  EXPERT_REFRESH_COOKIE,
  SELLER_REFRESH_COOKIE,
  parseCookies,
  setRefreshTokenCookie,
  clearRefreshTokenCookie,
} from '../../common/utils/cookie.util';
import type { AuthSessionScope, RefreshResponse, ClientAuditContext } from './auth.types';

@Controller('api/auth')
export class AuthController {
  constructor(
    @Inject(AuthService)
    private readonly authService: AuthService,
  ) {}

  /**
   * Extracts location and device context from request headers for security auditing.
   */
  private extractAuditContext(req: Request): ClientAuditContext {
    const forwarded = req.headers['x-forwarded-for'];
    const ip =
      (typeof forwarded === 'string'
        ? forwarded.split(',')[0].trim()
        : Array.isArray(forwarded)
          ? forwarded[0]
          : req.ip) || 'unknown';
    const userAgent = (req.headers['user-agent'] as string) || 'unknown';
    const location =
      (req.headers['x-client-location'] as string) ||
      (req.headers['cf-ipcountry'] as string) ||
      (req.headers['x-app-location'] as string) ||
      undefined;
    return { ip, userAgent, location };
  }

  private extractHeaderRefreshToken(req: Request): string | undefined {
    const tokenFromHeader = req.headers['x-refresh-token'];
    const raw = Array.isArray(tokenFromHeader) ? tokenFromHeader[0] : tokenFromHeader;
    return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : undefined;
  }

  /**
   * Shared handler for app-scoped refresh endpoints (`expert-refresh` and `seller-refresh`).
   * Header `x-refresh-token` takes priority over cookies so explicit mobile/Postman tokens
   * are never shadowed by a stale customer `refreshToken` cookie.
   */
  private async handleScopedRefresh(
    req: Request,
    res: Response,
    scope: Exclude<AuthSessionScope, 'customer'>,
    cookieName: string,
  ): Promise<RefreshResponse> {
    const cookies = parseCookies(req.headers.cookie);
    const tokenFromHeader = this.extractHeaderRefreshToken(req);
    const rawRefreshToken =
      tokenFromHeader || cookies[cookieName] || cookies[CUSTOMER_REFRESH_COOKIE];
    const auditContext = this.extractAuditContext(req);

    const session = await this.authService.refreshSession(
      rawRefreshToken || '',
      auditContext,
      scope,
    );

    const remainingMs =
      session.refreshTokenExpiresIn !== undefined
        ? Math.max(0, session.refreshTokenExpiresIn * 1000)
        : undefined;
    setRefreshTokenCookie(res, session.refreshToken, remainingMs, cookieName);

    res.setHeader('x-access-token', session.accessToken);
    res.setHeader('Authorization', `Bearer ${session.accessToken}`);
    res.setHeader('x-refresh-token', session.refreshToken);

    return {
      success: true,
      message: 'Token refreshed successfully',
      data: {
        accessToken: session.accessToken,
        tokenType: 'Bearer',
        expiresIn: session.expiresIn,
        refreshToken: session.refreshToken,
        refreshTokenExpiresIn: session.refreshTokenExpiresIn,
      },
    };
  }

  /**
   * Shared handler for app-scoped logout endpoints (`expert-logout` and `seller-logout`).
   * Revokes only the single matching app session and clears only that app's cookie.
   */
  private async handleScopedLogout(
    req: Request,
    res: Response,
    scope: Exclude<AuthSessionScope, 'customer'>,
    cookieName: string,
  ): Promise<{ success: boolean; message: string }> {
    const cookies = parseCookies(req.headers.cookie);
    const tokenFromHeader = this.extractHeaderRefreshToken(req);
    const rawRefreshToken =
      tokenFromHeader || cookies[cookieName] || cookies[CUSTOMER_REFRESH_COOKIE];
    const auditContext = this.extractAuditContext(req);

    if (rawRefreshToken) {
      await this.authService.revokeToken(rawRefreshToken, auditContext, scope);
    }

    clearRefreshTokenCookie(res, cookieName);

    return {
      success: true,
      message: 'Refresh token revoked successfully',
    };
  }

  /**
   * Customer / HAATZA Shopping / NEST Customer refresh endpoint.
   * Refreshes access token using the HttpOnly refresh token cookie (or x-refresh-token header).
   * Enforces sliding 180-day refresh-token expiry (each successful refresh extends expiry by 180 days) and records device & location context.
   */
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refreshToken(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RefreshResponse> {
    const cookies = parseCookies(req.headers.cookie);
    const tokenFromCookie = cookies[CUSTOMER_REFRESH_COOKIE];
    const tokenFromHeader = this.extractHeaderRefreshToken(req);

    const rawRefreshToken = tokenFromCookie || tokenFromHeader;
    const auditContext = this.extractAuditContext(req);

    const session = await this.authService.refreshSession(
      rawRefreshToken || '',
      auditContext,
      'customer',
    );

    // Set rotated refresh token in HttpOnly cookie with fresh 180-day sliding lifetime
    const maxAgeMs =
      session.refreshTokenExpiresIn !== undefined
        ? Math.max(0, session.refreshTokenExpiresIn * 1000)
        : undefined;
    setRefreshTokenCookie(res, session.refreshToken, maxAgeMs, CUSTOMER_REFRESH_COOKIE);

    // Provide access token in standard headers
    res.setHeader('x-access-token', session.accessToken);
    res.setHeader('Authorization', `Bearer ${session.accessToken}`);

    return {
      success: true,
      message: 'Token refreshed successfully',
      data: {
        accessToken: session.accessToken,
        tokenType: 'Bearer',
        expiresIn: session.expiresIn,
        refreshTokenExpiresIn: session.refreshTokenExpiresIn,
      },
    };
  }

  /**
   * Revokes customer refresh token and clears the customer authentication cookie (Logout).
   * Supports both POST /api/auth/revoke and POST /api/auth/logout.
   */
  @Post(['revoke', 'logout'])
  @HttpCode(HttpStatus.OK)
  async revokeToken(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ success: boolean; message: string }> {
    const cookies = parseCookies(req.headers.cookie);
    const tokenFromCookie = cookies[CUSTOMER_REFRESH_COOKIE];
    const tokenFromHeader = this.extractHeaderRefreshToken(req);

    const rawRefreshToken = tokenFromCookie || tokenFromHeader;
    const auditContext = this.extractAuditContext(req);

    if (rawRefreshToken) {
      await this.authService.revokeToken(rawRefreshToken, auditContext, 'customer');
    }

    clearRefreshTokenCookie(res, CUSTOMER_REFRESH_COOKIE);

    return {
      success: true,
      message: 'Refresh token revoked successfully',
    };
  }

  /**
   * NEST Expert App refresh endpoint.
   * Accepts `x-refresh-token` header or `expertRefreshToken` / `refreshToken` cookie.
   */
  @Post('expert-refresh')
  @HttpCode(HttpStatus.OK)
  async expertRefreshToken(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RefreshResponse> {
    return this.handleScopedRefresh(req, res, 'expert', EXPERT_REFRESH_COOKIE);
  }

  /**
   * NEST Expert App logout endpoint.
   * Revokes only the matching expert refresh-token session and clears `expertRefreshToken`.
   */
  @Post('expert-logout')
  @HttpCode(HttpStatus.OK)
  async expertLogout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ success: boolean; message: string }> {
    return this.handleScopedLogout(req, res, 'expert', EXPERT_REFRESH_COOKIE);
  }

  /**
   * HAATZA Seller App refresh endpoint.
   * Accepts `x-refresh-token` header or `sellerRefreshToken` / `refreshToken` cookie.
   */
  @Post('seller-refresh')
  @HttpCode(HttpStatus.OK)
  async sellerRefreshToken(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RefreshResponse> {
    return this.handleScopedRefresh(req, res, 'seller', SELLER_REFRESH_COOKIE);
  }

  /**
   * HAATZA Seller App logout endpoint.
   * Revokes only the matching seller refresh-token session and clears `sellerRefreshToken`.
   */
  @Post('seller-logout')
  @HttpCode(HttpStatus.OK)
  async sellerLogout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ success: boolean; message: string }> {
    return this.handleScopedLogout(req, res, 'seller', SELLER_REFRESH_COOKIE);
  }
}


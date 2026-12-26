import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from '../../modules/auth/auth.service';
import type { JwtPayload } from '../../modules/auth/auth.types';

export interface AuthenticatedMemberRequest extends Request {
  user?: Pick<JwtPayload, 'sub' | 'email' | 'role'>;
  memberUserId?: string;
}

/**
 * Member authentication guard validating Bearer access tokens via AuthService.verifyAccessToken.
 * Sets req.memberUserId from payload.sub and rejects with 403 if body.user_id differs from the token.
 */
@Injectable()
export class MemberAuthGuard implements CanActivate {
  constructor(
    @Inject(AuthService)
    private readonly authService: AuthService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedMemberRequest>();
    const authHeader = request.headers['authorization'];
    const rawAuthHeader = Array.isArray(authHeader) ? authHeader[0] : authHeader;
    const xAccessTokenHeader = request.headers['x-access-token'];
    const rawXAccessToken = Array.isArray(xAccessTokenHeader)
      ? xAccessTokenHeader[0]
      : xAccessTokenHeader;

    const rawHeader =
      rawAuthHeader && typeof rawAuthHeader === 'string' && rawAuthHeader.trim()
        ? rawAuthHeader
        : rawXAccessToken;

    if (!rawHeader || typeof rawHeader !== 'string' || !rawHeader.trim()) {
      throw new UnauthorizedException({
        success: false,
        message: 'Authentication required: Authorization Bearer token is missing.',
        errors: [],
      });
    }

    const trimmedHeader = rawHeader.trim();
    const token = trimmedHeader.startsWith('Bearer ')
      ? trimmedHeader.substring(7).trim()
      : trimmedHeader;

    if (!token) {
      throw new UnauthorizedException({
        success: false,
        message: 'Authentication required: Authorization Bearer token is missing.',
        errors: [],
      });
    }

    const payload = this.authService.verifyAccessToken(token);
    if (!payload.sub || typeof payload.sub !== 'string' || !payload.sub.trim()) {
      throw new UnauthorizedException({
        success: false,
        message: 'Invalid access token: missing user subject',
        errors: [],
      });
    }

    const tokenUserId = payload.sub.trim();
    const body = request.body as Record<string, unknown> | undefined;
    if (body && typeof body === 'object' && body.user_id !== undefined && body.user_id !== null) {
      const bodyUserId = String(body.user_id).trim();
      if (bodyUserId.length > 0 && bodyUserId !== tokenUserId) {
        throw new ForbiddenException({
          success: false,
          message: 'Forbidden: user_id in request body does not match authenticated user',
          errors: [],
        });
      }
    }

    request.user = {
      sub: tokenUserId,
      email: payload.email,
      role: payload.role,
    };
    request.memberUserId = tokenUserId;
    return true;
  }
}

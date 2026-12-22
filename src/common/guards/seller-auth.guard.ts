import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { PrismaService } from '../../database/prisma.service';
import { AuthService } from '../../modules/auth/auth.service';
import type { JwtPayload } from '../../modules/auth/auth.types';

export interface AuthenticatedSeller {
  userId: string;
  sellerId: string;
  email: string;
  name: string;
}

export interface AuthenticatedSellerRequest extends Request {
  user?: Pick<JwtPayload, 'sub' | 'email' | 'role'>;
  seller?: AuthenticatedSeller;
}

/**
 * Seller authentication guard that reuses AuthService.verifyAccessToken()
 * and verifies seller status directly against public.user_masters.
 *
 * - 401 Unauthorized: missing, malformed, invalid, or expired Bearer token, or missing subject.
 * - 403 Forbidden: authenticated user is missing, not a seller, inactive, or lacks a sellerId.
 * - Attaches verified seller context to `request.seller` (and `request.user`).
 */
@Injectable()
export class SellerAuthGuard implements CanActivate {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(AuthService)
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedSellerRequest>();
    const authHeader = request.headers['authorization'];
    const rawHeader = Array.isArray(authHeader) ? authHeader[0] : authHeader;

    if (!rawHeader || typeof rawHeader !== 'string' || !rawHeader.trim()) {
      throw new UnauthorizedException({
        success: false,
        message: 'Authentication required: Authorization Bearer token is missing.',
        errors: [],
      });
    }

    const match = rawHeader.trim().match(/^Bearer\s+(\S+)$/i);
    if (!match || !match[1]) {
      throw new UnauthorizedException({
        success: false,
        message: 'Authentication required: Invalid Authorization Bearer header format.',
        errors: [],
      });
    }

    const token = match[1].trim();
    const payload = this.authService.verifyAccessToken(token);

    if (!payload.sub || typeof payload.sub !== 'string' || !payload.sub.trim()) {
      throw new UnauthorizedException({
        success: false,
        message: 'Invalid access token: missing user subject',
        errors: [],
      });
    }

    const userId = payload.sub.trim();

    // Verify current seller status in PostgreSQL (do not trust JWT claims alone)
    const user = await this.prisma.userMaster.findUnique({
      where: { userId },
      select: {
        userId: true,
        sellerId: true,
        email: true,
        name: true,
        isSeller: true,
        status: true,
      },
    });

    if (!user || user.isSeller !== true) {
      throw new ForbiddenException({
        success: false,
        message: 'Forbidden: Account is not registered as a seller',
        errors: [],
      });
    }

    if (user.status !== true) {
      throw new ForbiddenException({
        success: false,
        message: 'Forbidden: Seller account is inactive',
        errors: [],
      });
    }

    const sellerId = typeof user.sellerId === 'string' ? user.sellerId.trim() : '';
    if (!sellerId) {
      throw new ForbiddenException({
        success: false,
        message: 'Forbidden: Seller profile is incomplete (missing sellerId)',
        errors: [],
      });
    }

    request.user = {
      sub: user.userId,
      email: payload.email,
      role: payload.role,
    };
    request.seller = {
      userId: user.userId,
      sellerId,
      email: user.email,
      name: user.name,
    };

    return true;
  }
}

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

export interface AuthenticatedExpert {
  userId: string;
  expertId: string;
  email: string;
  name: string;
}

export interface AuthenticatedExpertRequest extends Request {
  user?: Pick<JwtPayload, 'sub' | 'email' | 'role'>;
  expert?: AuthenticatedExpert;
}

/**
 * Expert authentication guard that reuses AuthService.verifyAccessToken()
 * and verifies NEST expert status directly against public.user_masters.
 * Intended for NEW tracking APIs only — do not apply to existing APIs.
 */
@Injectable()
export class ExpertAuthGuard implements CanActivate {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(AuthService)
    private readonly authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedExpertRequest>();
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

    // Verify current expert status in PostgreSQL (do not trust JWT claims alone)
    const user = await this.prisma.userMaster.findUnique({
      where: { userId },
      select: {
        userId: true,
        expertId: true,
        email: true,
        name: true,
        isNestExpert: true,
        status: true,
      },
    });

    if (!user || user.isNestExpert !== true) {
      throw new ForbiddenException({
        success: false,
        message: 'Forbidden: Account is not registered as a NEST expert',
        errors: [],
      });
    }

    if (user.status !== true) {
      throw new ForbiddenException({
        success: false,
        message: 'Forbidden: Expert account is inactive',
        errors: [],
      });
    }

    const expertId = typeof user.expertId === 'string' ? user.expertId.trim() : '';
    if (!expertId) {
      throw new ForbiddenException({
        success: false,
        message: 'Forbidden: Expert profile is incomplete (missing expertId)',
        errors: [],
      });
    }

    request.user = {
      sub: user.userId,
      email: payload.email,
      role: payload.role,
    };
    request.expert = {
      userId: user.userId,
      expertId,
      email: user.email,
      name: user.name,
    };

    return true;
  }
}

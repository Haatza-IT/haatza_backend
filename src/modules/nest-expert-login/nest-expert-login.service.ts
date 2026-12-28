import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import type { Response } from 'express';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { verifyPassword } from '../../common/utils/password.util';
import {
  EXPERT_REFRESH_COOKIE,
  setRefreshTokenCookie,
} from '../../common/utils/cookie.util';
import { TtlCache } from '../../common/utils/ttl-cache';
import { AuthService } from '../auth/auth.service';
import type { ClientAuditContext } from '../auth/auth.types';
import type {
  CheckExpertStatusQueryDto,
  ExpertLoginEmailDto,
  ExpertVerifyOtpDto,
} from './nest-expert-login.schema';
import {
  NEST_EXPERT_LOGIN_MESSAGES,
  type CheckExpertStatusResponse,
  type ExpertLoginResponse,
  type ExpertVerifyOtpResponse,
} from './nest-expert-login.types';

interface UserExpertLoginRow {
  userId: string;
  name: string;
  email: string;
  phoneNumber: string;
  password: string;
  isNestExpert: boolean;
  status: boolean;
  expert_fcm_token: string | null;
  expert_id: string | null;
  expert_photo: string | null;
}

interface UserExpertStatusRow {
  userId: string;
  email: string;
  phoneNumber: string;
  isNestExpert: boolean;
  status: boolean;
  expert_id: string | null;
}

const STATUS_CACHE_TTL_MS = 30_000;
const STATUS_CACHE_MAX_ENTRIES = 1_000;
const MAX_OTP_VERIFY_ATTEMPTS = 5;

@Injectable()
export class NestExpertLoginService {
  private readonly statusCache = new TtlCache<CheckExpertStatusResponse>(
    STATUS_CACHE_TTL_MS,
    STATUS_CACHE_MAX_ENTRIES,
  );

  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(AuthService)
    private readonly authService: AuthService,
  ) { }

  private throwInvalidCredentials(): never {
    throw new UnauthorizedException({
      success: false,
      message: NEST_EXPERT_LOGIN_MESSAGES.INVALID_CREDENTIALS,
      errors: [],
    });
  }

  private getOtpEncryptionKey(): Buffer {
    const rawKey =
      process.env.OTP_ENCRYPTION_KEY ||
      process.env.JWT_SECRET ||
      'haatza_secure_otp_default_encryption_key_2026';
    return crypto.createHash('sha256').update(rawKey).digest();
  }

  private verifyOtpHash(inputOtp: string, storedHash: string): boolean {
    const inputHash = crypto.createHash('sha256').update(inputOtp).digest('hex');
    if (inputHash.length !== storedHash.length) return false;
    return crypto.timingSafeEqual(
      Buffer.from(inputHash, 'hex'),
      Buffer.from(storedHash, 'hex'),
    );
  }

  private decryptOtp(payload: string): string | null {
    try {
      const parts = payload.split(':');
      if (parts.length !== 3) return null;
      const [ivHex, authTagHex, cipherHex] = parts;
      const iv = Buffer.from(ivHex, 'hex');
      const authTag = Buffer.from(authTagHex, 'hex');
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        this.getOtpEncryptionKey(),
        iv,
      );
      decipher.setAuthTag(authTag);
      let decrypted = decipher.update(cipherHex, 'hex', 'utf8');
      decrypted += decipher.final('utf8');
      return decrypted;
    } catch {
      return null;
    }
  }

  /**
   * Authenticates a NEST expert via email and password against user_masters.
   */
  async expertLoginEmail(
    dto: ExpertLoginEmailDto,
    context?: ClientAuditContext,
    res?: Response,
  ): Promise<ExpertLoginResponse> {
    const rows = await this.prisma.$queryRaw<UserExpertLoginRow[]>(Prisma.sql`
      SELECT
        "userId",
        name,
        email,
        "phoneNumber",
        password,
        "isNestExpert",
        status,
        expert_fcm_token,
        expert_id,
        expert_photo
      FROM user_masters
      WHERE email = ${dto.email}
      LIMIT 1
    `);

    const user = rows[0];
    if (!user || !user.password || !user.status || user.isNestExpert !== true) {
      this.throwInvalidCredentials();
    }

    const isPasswordValid = await verifyPassword(dto.password, user.password);
    if (!isPasswordValid) {
      this.throwInvalidCredentials();
    }

    let currentFcmToken = user.expert_fcm_token ?? '';
    if (dto.fcm_token) {
      await this.prisma.$executeRaw(Prisma.sql`
        UPDATE public.user_masters
        SET expert_fcm_token = ${dto.fcm_token}
        WHERE "userId" = ${user.userId}
      `);
      currentFcmToken = dto.fcm_token;
    }

    // Create expert-scoped session using existing global AuthService (keeps role: 'member' JWT payload untouched)
    const session = await this.authService.createSession(
      user.userId,
      user.email,
      context,
      'expert',
    );
    if (res && typeof res.cookie === 'function') {
      setRefreshTokenCookie(res, session.refreshToken, undefined, EXPERT_REFRESH_COOKIE);
    }
    if (res && typeof res.setHeader === 'function') {
      res.setHeader('x-access-token', session.accessToken);
      res.setHeader('Authorization', `Bearer ${session.accessToken}`);
      res.setHeader('x-refresh-token', session.refreshToken);
    }

    return {
      success: true,
      message: NEST_EXPERT_LOGIN_MESSAGES.LOGIN_SUCCESS,
      data: {
        user_id: user.userId ?? '',
        name: user.name ?? '',
        email: user.email ?? '',
        phone_number: user.phoneNumber ?? '',
        expert_fcm_token: currentFcmToken,
        expert_id: user.expert_id ?? '',
        expert_photo: user.expert_photo ?? '',
        is_nest_expert: Boolean(user.isNestExpert),
      },
    };
  }

  /**
   * Checks whether a user in user_masters is registered as an eligible NEST expert.
   */
  async checkExpertStatus(
    query: CheckExpertStatusQueryDto,
  ): Promise<CheckExpertStatusResponse> {
    const cacheKey = query.email ? `e:${query.email}` : `p:${query.phone_number!}`;

    return this.statusCache.get(cacheKey, async () => {
      const rows = query.email
        ? await this.prisma.$queryRaw<UserExpertStatusRow[]>(Prisma.sql`
            SELECT
              "userId",
              email,
              "phoneNumber",
              "isNestExpert",
              status,
              expert_id
            FROM user_masters
            WHERE email = ${query.email}
            LIMIT 1
          `)
        : await this.prisma.$queryRaw<UserExpertStatusRow[]>(Prisma.sql`
            SELECT
              "userId",
              email,
              "phoneNumber",
              "isNestExpert",
              status,
              expert_id
            FROM user_masters
            WHERE "phoneNumber" = ${query.phone_number!}
            LIMIT 1
          `);

      const user = rows[0];
      if (!user || !user.status || user.isNestExpert !== true) {
        return {
          success: false,
          message: NEST_EXPERT_LOGIN_MESSAGES.EXPERT_NOT_AVAILABLE,
        };
      }

      return {
        success: true,
        message: NEST_EXPERT_LOGIN_MESSAGES.EXPERT_VERIFIED,
        data: {
          user_id: user.userId ?? '',
          expert_id: user.expert_id ?? '',
          email: user.email ?? '',
          phone_number: user.phoneNumber ?? '',
          is_nest_expert: true,
        },
      };
    });
  }

  /**
   * Verifies a NEST expert's OTP against otp_storage and validates the expert record in user_masters.
   * user_id and expert_id are looked up from user_masters by phone number (not supplied by the client).
   */
  async expertVerifyOtp(
    dto: ExpertVerifyOtpDto,
    context?: ClientAuditContext,
    res?: Response,
  ): Promise<ExpertVerifyOtpResponse> {
    const purpose = dto.purpose || 'login';
    if (purpose.trim().toLowerCase().startsWith('booking:')) {
      throw new BadRequestException({
        success: false,
        message: 'Invalid OTP purpose for authentication',
        errors: [],
      });
    }

    // Fetch latest OTP record and user_masters record in parallel to save a DB round-trip
    const [otpRecord, userRows] = await Promise.all([
      this.prisma.otpStorage.findFirst({
        where: {
          phoneNumber: dto.phone_number,
          purpose,
          NOT: { purpose: { startsWith: 'booking:' } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.$queryRaw<UserExpertLoginRow[]>(Prisma.sql`
        SELECT
          "userId",
          name,
          email,
          "phoneNumber",
          password,
          "isNestExpert",
          status,
          expert_fcm_token,
          expert_id,
          expert_photo
        FROM user_masters
        WHERE "phoneNumber" = ${dto.phone_number}
        LIMIT 1
      `),
    ]);

    if (!otpRecord) {
      throw new BadRequestException({
        success: false,
        message: NEST_EXPERT_LOGIN_MESSAGES.INVALID_OTP,
        errors: [],
      });
    }

    if (otpRecord.isVerified) {
      throw new BadRequestException({
        success: false,
        message: NEST_EXPERT_LOGIN_MESSAGES.OTP_ALREADY_USED,
        errors: [],
      });
    }

    if (otpRecord.attempts >= MAX_OTP_VERIFY_ATTEMPTS) {
      throw new BadRequestException({
        success: false,
        message: NEST_EXPERT_LOGIN_MESSAGES.OTP_MAX_ATTEMPTS,
        errors: [],
      });
    }

    if (new Date() > otpRecord.expiresAt) {
      throw new BadRequestException({
        success: false,
        message: NEST_EXPERT_LOGIN_MESSAGES.OTP_EXPIRED,
        errors: [],
      });
    }

    let isOtpValid = this.verifyOtpHash(dto.otp, otpRecord.otpHash);
    if (!isOtpValid && otpRecord.otpCode) {
      const decrypted = this.decryptOtp(otpRecord.otpCode);
      if (decrypted && decrypted === dto.otp) {
        isOtpValid = true;
      } else if (otpRecord.otpCode === dto.otp) {
        isOtpValid = true;
      }
    }

    if (!isOtpValid) {
      await this.prisma.otpStorage.update({
        where: { id: otpRecord.id },
        data: { attempts: { increment: 1 } },
      });

      throw new BadRequestException({
        success: false,
        message: NEST_EXPERT_LOGIN_MESSAGES.INVALID_OTP,
        errors: [],
      });
    }

    // Validate user_masters record and expert details from DB (nothing is trusted from the client)
    const user = userRows[0];
    if (!user) {
      throw new UnauthorizedException({
        success: false,
        message: NEST_EXPERT_LOGIN_MESSAGES.EXPERT_VERIFICATION_FAILED,
        errors: [],
      });
    }

    if (!user.status || user.isNestExpert !== true) {
      throw new ForbiddenException({
        success: false,
        message: NEST_EXPERT_LOGIN_MESSAGES.EXPERT_NOT_AVAILABLE,
        errors: [],
      });
    }

    if (!user.expert_id) {
      throw new UnauthorizedException({
        success: false,
        message: NEST_EXPERT_LOGIN_MESSAGES.EXPERT_VERIFICATION_FAILED,
        errors: [],
      });
    }

    // Atomically mark OTP as verified (prevents replay / concurrent reuse)
    const consumed = await this.prisma.otpStorage.updateMany({
      where: {
        id: otpRecord.id,
        isVerified: false,
      },
      data: {
        isVerified: true,
        verifiedAt: new Date(),
      },
    });

    if (consumed.count === 0) {
      throw new BadRequestException({
        success: false,
        message: NEST_EXPERT_LOGIN_MESSAGES.OTP_ALREADY_USED,
        errors: [],
      });
    }

    // Create expert-scoped session using existing global AuthService (keeps role: 'member' JWT payload untouched)
    const session = await this.authService.createSession(
      user.userId,
      user.email,
      context,
      'expert',
    );
    if (res && typeof res.cookie === 'function') {
      setRefreshTokenCookie(res, session.refreshToken, undefined, EXPERT_REFRESH_COOKIE);
    }
    if (res && typeof res.setHeader === 'function') {
      res.setHeader('x-access-token', session.accessToken);
      res.setHeader('Authorization', `Bearer ${session.accessToken}`);
      res.setHeader('x-refresh-token', session.refreshToken);
    }

    return {
      success: true,
      message: NEST_EXPERT_LOGIN_MESSAGES.OTP_VERIFIED,
      data: {
        user_id: user.userId ?? '',
        name: user.name ?? '',
        email: user.email ?? '',
        phone_number: user.phoneNumber ?? '',
        expert_fcm_token: user.expert_fcm_token ?? '',
        expert_id: user.expert_id ?? '',
        expert_photo: user.expert_photo ?? '',
        is_nest_expert: Boolean(user.isNestExpert),
      },
    };
  }
}
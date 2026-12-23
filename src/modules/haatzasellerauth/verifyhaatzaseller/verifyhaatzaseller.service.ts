import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import type { Response } from 'express';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import {
  SELLER_REFRESH_COOKIE,
  setRefreshTokenCookie,
} from '../../../common/utils/cookie.util';
import { AuthService } from '../../auth/auth.service';
import type { ClientAuditContext } from '../../auth/auth.types';
import type { VerifyHaatzaSellerOtpDto } from './verifyhaatzaseller.schema';
import type {
  HaatzaSellerDetails,
  VerifyHaatzaSellerOtpResponse,
} from './verifyhaatzaseller.types';

const MAX_OTP_VERIFY_ATTEMPTS = 5;

const str = (v: string | null | undefined): string =>
  v === null || v === undefined ? '' : String(v);

const num = (v: number | string | null | undefined): number => {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const bool = (v: boolean | null | undefined): boolean => v === true;

const iso = (v: Date | string | null | undefined): string => {
  if (!v) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString();
  const parsed = new Date(v);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
};

interface SellerUserRow {
  userId: string;
  name: string;
  email: string;
  phoneNumber: string;
  referralCode: string;
  referredByCode: string | null;
  isSeller: boolean;
  status: boolean;
  sellerId: string | null;
  sellerAddress1: string | null;
  sellerAddress2: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  pinCode: string | null;
  sellerPickupAddress: string | null;
  pickupLocationId: string | null;
  sellerOnboardedAt: Date | null;
  latitude: number | null;
  longitude: number | null;
  bankName: string | null;
  accountHolderName: string | null;
  accountNumber: string | null;
  ifscCode: string | null;
  accountManager: string | null;
  gstin: string | null;
  companyName: string | null;
  panNumber: string | null;
  isGSTRegistered: boolean;
  createdAt: Date;
  updatedAt: Date;
  created_by: string | null;
  updated_by: string | null;
  seller_fcm_token: string | null;
}

function mapSellerDetails(row: SellerUserRow): HaatzaSellerDetails {
  return {
    userId: str(row.userId),
    name: str(row.name),
    email: str(row.email),
    phoneNumber: str(row.phoneNumber),
    referralCode: str(row.referralCode),
    referredByCode: str(row.referredByCode),
    isSeller: bool(row.isSeller),
    status: bool(row.status),
    sellerId: str(row.sellerId),
    sellerAddress1: str(row.sellerAddress1),
    sellerAddress2: str(row.sellerAddress2),
    city: str(row.city),
    state: str(row.state),
    country: str(row.country),
    pinCode: str(row.pinCode),
    sellerPickupAddress: str(row.sellerPickupAddress),
    pickupLocationId: str(row.pickupLocationId),
    sellerOnboardedAt: iso(row.sellerOnboardedAt),
    latitude: num(row.latitude),
    longitude: num(row.longitude),
    bankName: str(row.bankName),
    accountHolderName: str(row.accountHolderName),
    accountNumber: str(row.accountNumber),
    ifscCode: str(row.ifscCode),
    accountManager: str(row.accountManager),
    gstin: str(row.gstin),
    companyName: str(row.companyName),
    panNumber: str(row.panNumber),
    isGSTRegistered: bool(row.isGSTRegistered),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    created_by: str(row.created_by),
    updated_by: str(row.updated_by),
    seller_fcm_token: str(row.seller_fcm_token),
  };
}

@Injectable()
export class VerifyHaatzaSellerService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(AuthService)
    private readonly authService: AuthService,
  ) {}

  /** Matches MemberAuthService encryption key derivation for otp_storage. */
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
   * Verifies a Haatza seller OTP against the existing `otp_storage` table,
   * creates a session via AuthService (headers + HttpOnly cookie),
   * and returns the exact existing 34 non-null seller fields from `public.user_masters`.
   */
  async verifySellerOtp(
    dto: VerifyHaatzaSellerOtpDto,
    context?: ClientAuditContext,
    res?: Response,
  ): Promise<VerifyHaatzaSellerOtpResponse> {
    const purpose = dto.purpose || 'login';
    if (purpose.trim().toLowerCase().startsWith('booking:')) {
      throw new BadRequestException({
        success: false,
        message: 'Invalid OTP purpose for authentication',
        errors: [],
      });
    }

    // Fetch latest OTP record and seller record in parallel
    const [otpRecord, sellerRows] = await Promise.all([
      this.prisma.otpStorage.findFirst({
        where: {
          phoneNumber: dto.phoneNumber,
          purpose,
          NOT: { purpose: { startsWith: 'booking:' } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.$queryRaw<SellerUserRow[]>(Prisma.sql`
        SELECT
          "userId",
          name,
          email,
          "phoneNumber",
          "referralCode",
          "referredByCode",
          "isSeller",
          status,
          "sellerId",
          "sellerAddress1",
          "sellerAddress2",
          city,
          state,
          country,
          "pinCode",
          "sellerPickupAddress",
          "pickupLocationId",
          "sellerOnboardedAt",
          latitude::float8 AS latitude,
          longitude::float8 AS longitude,
          "bankName",
          "accountHolderName",
          "accountNumber",
          "ifscCode",
          "accountManager",
          gstin,
          "companyName",
          "panNumber",
          "isGSTRegistered",
          "createdAt",
          "updatedAt",
          created_by,
          updated_by,
          seller_fcm_token
        FROM public.user_masters
        WHERE "phoneNumber" = ${dto.phoneNumber}
        LIMIT 1
      `),
    ]);

    if (!otpRecord) {
      throw new BadRequestException({
        success: false,
        message: 'Invalid or expired OTP',
        errors: [],
      });
    }

    if (otpRecord.isVerified) {
      throw new BadRequestException({
        success: false,
        message: 'OTP has already been used. Please request a new OTP.',
        errors: [],
      });
    }

    if (otpRecord.attempts >= MAX_OTP_VERIFY_ATTEMPTS) {
      throw new BadRequestException({
        success: false,
        message: 'Maximum OTP verification attempts exceeded. Please request a new OTP.',
        errors: [],
      });
    }

    if (new Date() > otpRecord.expiresAt) {
      throw new BadRequestException({
        success: false,
        message: 'OTP has expired. Please request a new OTP.',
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
        message: 'Invalid OTP',
        errors: [],
      });
    }

    // Validate seller record in user_masters before consuming the OTP
    const seller = sellerRows[0];
    if (!seller) {
      throw new UnauthorizedException({
        success: false,
        message: 'Seller account not found',
        errors: [],
      });
    }

    if (seller.isSeller !== true) {
      throw new ForbiddenException({
        success: false,
        message: 'Account is not registered as a seller',
        errors: [],
      });
    }

    if (seller.status !== true) {
      throw new ForbiddenException({
        success: false,
        message: 'Seller account is inactive',
        errors: [],
      });
    }

    // Atomically mark OTP as verified to prevent replay / concurrent reuse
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
        message: 'OTP has already been used. Please request a new OTP.',
        errors: [],
      });
    }

    // Create seller-scoped session using existing global AuthService (keeps role: 'member' JWT payload untouched)
    const session = await this.authService.createSession(
      seller.userId,
      seller.email,
      context,
      'seller',
    );
    if (res && typeof res.cookie === 'function') {
      setRefreshTokenCookie(res, session.refreshToken, undefined, SELLER_REFRESH_COOKIE);
    }
    if (res && typeof res.setHeader === 'function') {
      res.setHeader('x-access-token', session.accessToken);
      res.setHeader('Authorization', `Bearer ${session.accessToken}`);
      res.setHeader('x-refresh-token', session.refreshToken);
    }

    return {
      status: 'success',
      message: {
        success: true,
        message: 'OTP verified successfully',
        seller: mapSellerDetails(seller),
      },
    };
  }
}

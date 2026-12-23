import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import { verifyPassword } from '../../../common/utils/password.util';
import {
  SELLER_REFRESH_COOKIE,
  setRefreshTokenCookie,
} from '../../../common/utils/cookie.util';
import { AuthService } from '../../auth/auth.service';
import type { ClientAuditContext } from '../../auth/auth.types';
import type { SellerLoginEmailDto } from './sellerlogin.schema';
import type {
  SellerLoginDetails,
  SellerLoginEmailResponse,
} from './sellerlogin.types';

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

interface SellerLoginRow {
  userId: string;
  name: string;
  email: string;
  phoneNumber: string;
  password: string;
  referralCode: string;
  referredByCode: string | null;
  isSeller: boolean;
  isSellerOnboarded: boolean;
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

function mapSellerLoginDetails(row: SellerLoginRow): SellerLoginDetails {
  return {
    userId: str(row.userId),
    name: str(row.name),
    email: str(row.email),
    phoneNumber: str(row.phoneNumber),
    referralCode: str(row.referralCode),
    referredByCode: str(row.referredByCode),
    isSeller: bool(row.isSeller),
    isSellerOnboarded: bool(row.isSellerOnboarded),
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
export class SellerLoginService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(AuthService)
    private readonly authService: AuthService,
  ) {}

  /**
   * Authenticates a Haatza seller via email and password against public.user_masters.
   * Reuses verifyPassword (bcryptjs) and AuthService.createSession() for JWT + refresh token.
   * Delivers tokens via headers/HttpOnly cookie and returns the exact existing 35-field body.
   */
  async loginWithEmail(
    dto: SellerLoginEmailDto,
    context?: ClientAuditContext,
    res?: Response,
  ): Promise<SellerLoginEmailResponse> {
    const rows = await this.prisma.$queryRaw<SellerLoginRow[]>(Prisma.sql`
      SELECT
        "userId",
        name,
        email,
        "phoneNumber",
        password,
        "referralCode",
        "referredByCode",
        "isSeller",
        "isSellerOnboarded",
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
      WHERE lower(email) = lower(${dto.email})
      LIMIT 1
    `);

    const user = rows[0];
    if (!user || !user.password) {
      throw new UnauthorizedException({
        success: false,
        message: 'Invalid email or password',
        errors: [],
      });
    }

    const isPasswordValid = await verifyPassword(dto.password, user.password);
    if (!isPasswordValid) {
      throw new UnauthorizedException({
        success: false,
        message: 'Invalid email or password',
        errors: [],
      });
    }

    if (user.isSeller !== true) {
      throw new ForbiddenException({
        success: false,
        message: 'Account is not registered as a seller',
        errors: [],
      });
    }

    if (user.status !== true) {
      throw new ForbiddenException({
        success: false,
        message: 'Seller account is inactive',
        errors: [],
      });
    }

    // Create seller-scoped session using existing global AuthService (keeps role: 'member' JWT payload untouched)
    const session = await this.authService.createSession(
      user.userId,
      user.email,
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
        message: 'Login successful',
        seller: mapSellerLoginDetails(user),
      },
    };
  }
}

import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { verifyPassword } from '../../common/utils/password.util';
import { TtlCache } from '../../common/utils/ttl-cache';
import type {
  CheckExpertStatusQueryDto,
  ExpertLoginEmailDto,
} from './nest-expert-login.schema';
import {
  NEST_EXPERT_LOGIN_MESSAGES,
  type CheckExpertStatusResponse,
  type ExpertLoginResponse,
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
}

interface UserExpertStatusRow {
  userId: string;
  email: string;
  phoneNumber: string;
  isNestExpert: boolean;
  status: boolean;
}

const STATUS_CACHE_TTL_MS = 30_000;
const STATUS_CACHE_MAX_ENTRIES = 1_000;

@Injectable()
export class NestExpertLoginService {
  private readonly statusCache = new TtlCache<CheckExpertStatusResponse>(
    STATUS_CACHE_TTL_MS,
    STATUS_CACHE_MAX_ENTRIES,
  );

  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
  ) {}

  private throwInvalidCredentials(): never {
    throw new UnauthorizedException({
      success: false,
      message: NEST_EXPERT_LOGIN_MESSAGES.INVALID_CREDENTIALS,
      errors: [],
    });
  }

  /**
   * Authenticates a NEST expert via email and password against user_masters.
   */
  async expertLoginEmail(dto: ExpertLoginEmailDto): Promise<ExpertLoginResponse> {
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
        expert_id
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

    return {
      success: true,
      message: NEST_EXPERT_LOGIN_MESSAGES.LOGIN_SUCCESS,
      data: {
        user_id: user.userId ?? '',
        name: user.name ?? '',
        email: user.email ?? '',
        phone_number: user.phoneNumber ?? '',
        expert_fcm_token: user.expert_fcm_token ?? '',
        expert_id: user.expert_id ?? '',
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
              status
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
              status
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
          email: user.email ?? '',
          phone_number: user.phoneNumber ?? '',
          is_nest_expert: true,
        },
      };
    });
  }
}

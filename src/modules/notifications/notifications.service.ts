import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import type Redis from 'ioredis';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { REDIS } from '../../common/redis/redis.module';

export interface SendFcmNotificationInput {
  token: string | null | undefined;
  title: string;
  body: string;
  data?: Record<string, string>;
}

/**
 * Reusable Firebase Cloud Messaging (FCM) notification service.
 * Initializes Firebase Admin SDK once using FIREBASE_PROJECT_ID,
 * FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY from ConfigService.
 * Never logs or exposes credentials or secrets.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private app: App | null = null;
  private messaging: Messaging | null = null;
  private missingConfigWarned = false;
  private readonly memoryDedup = new Map<string, number>();

  constructor(
    @Inject(ConfigService)
    private readonly configService: ConfigService,
    @Optional()
    @Inject(PrismaService)
    private readonly prisma?: PrismaService,
    @Optional()
    @Inject(REDIS)
    private readonly redis?: Redis,
  ) {}

  private normalizePrivateKey(raw: string): string {
    return raw
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/\\n/g, '\n');
  }

  private getMessagingClient(): Messaging | null {
    if (this.messaging) return this.messaging;

    const existingApps = getApps();
    if (existingApps.length > 0) {
      this.app = existingApps[0];
      this.messaging = getMessaging(this.app);
      return this.messaging;
    }

    const projectId = (this.configService.get<string>('FIREBASE_PROJECT_ID') ?? '').trim();
    const clientEmail = (this.configService.get<string>('FIREBASE_CLIENT_EMAIL') ?? '').trim();
    const rawPrivateKey = this.configService.get<string>('FIREBASE_PRIVATE_KEY') ?? '';
    const privateKey = this.normalizePrivateKey(rawPrivateKey);

    if (!projectId || !clientEmail || !privateKey) {
      if (!this.missingConfigWarned) {
        this.missingConfigWarned = true;
        this.logger.warn(
          'Firebase credentials are not configured; FCM notifications will be skipped.',
        );
      }
      return null;
    }

    try {
      this.app = initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey,
        }),
      });
      this.messaging = getMessaging(this.app);
      this.logger.log('Firebase Admin SDK initialized successfully.');
      return this.messaging;
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Initialization failed';
      this.logger.error(`Firebase Admin SDK initialization failed: ${reason}`);
      return null;
    }
  }

  /**
   * Sends a single FCM push notification to a device token.
   * Never throws: missing tokens, missing config, or Firebase errors are safely logged.
   */
  async sendToToken(input: SendFcmNotificationInput): Promise<boolean> {
    const token = typeof input.token === 'string' ? input.token.trim() : '';
    if (!token) {
      this.logger.debug(
        `Skipping FCM notification (type=${input.data?.type ?? 'unknown'}): empty device token.`,
      );
      return false;
    }

    const messaging = this.getMessagingClient();
    if (!messaging) {
      return false;
    }

    const stringData: Record<string, string> = {};
    if (input.data) {
      for (const [k, v] of Object.entries(input.data)) {
        if (v !== undefined && v !== null) {
          stringData[k] = String(v);
        }
      }
    }

    try {
      await messaging.send({
        token,
        notification: {
          title: input.title,
          body: input.body,
        },
        data: stringData,
      });
      return true;
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Send failed';
      this.logger.warn(
        `FCM notification failed (type=${stringData.type ?? 'unknown'}, booking_id=${stringData.booking_id ?? stringData.bookingId ?? 'n/a'}): ${reason}`,
      );
      return false;
    }
  }

  /**
   * Acquires an atomic deduplication key in Redis (SET NX EX) with an in-memory fallback.
   * Returns true only for the first caller within ttlSeconds. Never throws.
   */
  async acquireDedupKey(key: string, ttlSeconds: number): Promise<boolean> {
    const fullKey = `notif:dedup:${key}`;
    if (this.redis) {
      try {
        const res = await this.redis.set(fullKey, '1', 'EX', ttlSeconds, 'NX');
        return res === 'OK';
      } catch (err) {
        this.logger.warn(
          `Redis dedup failed for key=${key}; using in-memory fallback: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const now = Date.now();
    // Periodically prune expired entries to keep memory bounded
    if (this.memoryDedup.size > 5000) {
      for (const [k, exp] of this.memoryDedup.entries()) {
        if (exp <= now) this.memoryDedup.delete(k);
      }
    }
    const existingExpiry = this.memoryDedup.get(fullKey);
    if (existingExpiry && existingExpiry > now) {
      return false;
    }
    this.memoryDedup.set(fullKey, now + ttlSeconds * 1000);
    return true;
  }

  /**
   * Fetches customer's fcmToken from user_masters and sends a push notification.
   * Optional dedupKey prevents duplicate sends. Never throws and never prints tokens.
   */
  async sendToCustomer(
    userId: string | null | undefined,
    input: Omit<SendFcmNotificationInput, 'token'>,
    dedup?: { key: string; ttlSeconds: number },
  ): Promise<boolean> {
    const id = typeof userId === 'string' ? userId.trim() : '';
    if (!id || !this.prisma) return false;

    try {
      if (dedup) {
        const allowed = await this.acquireDedupKey(dedup.key, dedup.ttlSeconds);
        if (!allowed) return false;
      }

      const customer = await this.prisma.userMaster.findUnique({
        where: { userId: id },
        select: { fcmToken: true },
      });
      const token = (customer?.fcmToken ?? '').trim();
      if (!token) {
        this.logger.debug(
          `Skipping customer push (type=${input.data?.type ?? 'unknown'}): no fcmToken for user=${id}`,
        );
        return false;
      }

      return await this.sendToToken({ ...input, token });
    } catch (err) {
      this.logger.warn(
        `Customer push failed (type=${input.data?.type ?? 'unknown'}, user=${id}): ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }

  /**
   * Fetches expert_fcm_token from public.user_masters via raw SQL and sends a push notification.
   * Optional dedupKey prevents duplicate sends. Never throws and never prints tokens.
   */
  async sendToExpert(
    expertId: string | null | undefined,
    input: Omit<SendFcmNotificationInput, 'token'>,
    dedup?: { key: string; ttlSeconds: number },
  ): Promise<boolean> {
    const id = typeof expertId === 'string' ? expertId.trim() : '';
    if (!id || !this.prisma) return false;

    try {
      if (dedup) {
        const allowed = await this.acquireDedupKey(dedup.key, dedup.ttlSeconds);
        if (!allowed) return false;
      }

      const rows = await this.prisma.$queryRaw<{ expert_fcm_token: string | null }[]>(Prisma.sql`
        SELECT expert_fcm_token
        FROM public.user_masters
        WHERE expert_id = ${id}
        LIMIT 1
      `);
      const token = (rows[0]?.expert_fcm_token ?? '').trim();
      if (!token) {
        this.logger.debug(
          `Skipping expert push (type=${input.data?.type ?? 'unknown'}): no expert_fcm_token for expert=${id}`,
        );
        return false;
      }

      return await this.sendToToken({ ...input, token });
    } catch (err) {
      this.logger.warn(
        `Expert push failed (type=${input.data?.type ?? 'unknown'}, expert=${id}): ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }
}

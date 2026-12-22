import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';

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

  constructor(
    @Inject(ConfigService)
    private readonly configService: ConfigService,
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
        `FCM notification failed (type=${stringData.type ?? 'unknown'}, booking_id=${stringData.booking_id ?? 'n/a'}): ${reason}`,
      );
      return false;
    }
  }
}

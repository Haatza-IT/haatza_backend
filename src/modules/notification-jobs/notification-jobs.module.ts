import { Injectable, Logger, Module } from '@nestjs/common';
import { Cron, CronExpression, ScheduleModule } from '@nestjs/schedule';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
// Database connection
import { PrismaService } from '../../database/prisma.service';

const MAX_ATTEMPTS = 3;
const SYSTEM = 'SYSTEM'; // used for created_by / updated_by

const render = (text: string | null, data: Record<string, unknown>) =>
    text?.replace(/{{(\w+)}}/g, (_, key) => String(data[key] ?? '')) ?? null;

/** Sends PUSH notifications through Firebase. */
@Injectable()
export class ChannelSender {
    constructor(private readonly prisma: PrismaService) { }

    async send(n: any): Promise<void> {
        if (n.channel === 'IN_APP') return; // the row itself is the message
        if (n.channel !== 'PUSH') throw new Error(`No provider for ${n.channel}`);

        // Start Firebase only if it is not already started
        if (!getApps().length) {
            initializeApp({
                credential: cert({
                    projectId: process.env.FIREBASE_PROJECT_ID,
                    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
                    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
                }),
            });
        }

        // Find the person's phone tokens
        const rows = await this.prisma.$queryRaw<{ token: string }[]>`
      SELECT token FROM notification_device_tokens
      WHERE recipient_type = ${n.recipient_type}
        AND recipient_id = ${n.recipient_id}
        AND is_active`;
        if (!rows.length) throw new Error('No phone token saved');

        const result = await getMessaging().sendEachForMulticast({
            tokens: rows.map((r) => r.token),
            notification: { title: n.title ?? '', body: n.body },
        });
        if (result.successCount === 0) {
            throw new Error(result.responses[0]?.error?.message ?? 'Firebase send failed');
        }
    }
}

@Injectable()
export class NotificationJobs {
    private readonly logger = new Logger(NotificationJobs.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly sender: ChannelSender,
    ) { }

    // Job 1: event -> one notification per person per channel
    @Cron(CronExpression.EVERY_5_SECONDS)
    async dispatch() {
        for (let i = 0; i < 100; i++) {
            let eventId: bigint | undefined;
            try {
                const found = await this.prisma.$transaction(async (tx) => {
                    const [event] = await tx.$queryRaw<any[]>`
            SELECT e.*, t.recipient_type, t.category
            FROM notification_events e
            JOIN notification_event_types t ON t.code = e.event_code
            WHERE e.status = 'PENDING' AND e.scheduled_at <= now() AND t.is_active
            ORDER BY e.scheduled_at
            LIMIT 1
            FOR UPDATE OF e SKIP LOCKED`;
                    if (!event) return false;
                    eventId = event.id;

                    const payload = event.payload;
                    const recipients: string[] = (payload.recipient_ids ?? [payload.expert_id])
                        .filter(Boolean)
                        .map(String);
                    const templates = await tx.$queryRaw<any[]>`
            SELECT * FROM notification_templates
            WHERE event_code = ${event.event_code} AND is_active`;
                    if (!recipients.length || !templates.length) {
                        throw new Error('No recipients or templates');
                    }

                    for (const t of templates) {
                        await tx.$executeRaw`
              INSERT INTO notifications
                (event_id, recipient_type, recipient_id, channel, title, body,
                 created_by, updated_by)
              SELECT ${event.id}::bigint, ${event.recipient_type}::varchar, r.id,
                     ${t.channel}::varchar, ${render(t.title, payload)}::varchar,
                     ${render(t.body, payload)}::text, ${SYSTEM}, ${SYSTEM}
              FROM unnest(${recipients}::text[]) AS r(id)
              WHERE NOT EXISTS (
                SELECT 1 FROM notification_preferences p
                WHERE p.recipient_type = ${event.recipient_type}
                  AND p.recipient_id = r.id
                  AND p.category = ${event.category}
                  AND p.channel = ${t.channel}
                  AND NOT p.is_enabled)
              ON CONFLICT DO NOTHING`;
                    }

                    await tx.$executeRaw`
            UPDATE notification_events
            SET status = 'PROCESSED', processed_at = now(),
                updated_at = now(), updated_by = ${SYSTEM}
            WHERE id = ${event.id}::bigint`;
                    return true;
                });
                if (!found) break;
            } catch (err) {
                this.logger.error(`Dispatch failed for event ${eventId}: ${err}`);
                if (!eventId) break;
                await this.prisma.$executeRaw`
          UPDATE notification_events
          SET status = 'FAILED', updated_at = now(), updated_by = ${SYSTEM}
          WHERE id = ${eventId}::bigint AND status = 'PENDING'`;
            }
        }
    }

    // Job 2: send waiting notifications, with retry
    @Cron(CronExpression.EVERY_5_SECONDS)
    async sendQueued() {
        const rows = await this.prisma.$queryRaw<any[]>`
      WITH claimed AS (
        UPDATE notifications
        SET status = 'SENDING', claimed_at = now(),
            updated_at = now(), updated_by = ${SYSTEM}
        WHERE id IN (
          SELECT id FROM notifications
          WHERE status = 'QUEUED' AND next_attempt_at <= now()
          ORDER BY next_attempt_at
          LIMIT 200
          FOR UPDATE SKIP LOCKED)
        RETURNING *)
      SELECT * FROM claimed`;

        for (const n of rows) {
            try {
                await this.sender.send(n);
                await this.prisma.$executeRaw`
          UPDATE notifications
          SET status = 'SENT', sent_at = now(),
              updated_at = now(), updated_by = ${SYSTEM}
          WHERE id = ${n.id}::bigint`;
            } catch (err) {
                await this.prisma.$executeRaw`
          UPDATE notifications SET
            retry_count = retry_count + 1,
            status = CASE WHEN retry_count + 1 >= ${MAX_ATTEMPTS}
                          THEN 'FAILED' ELSE 'QUEUED' END,
            next_attempt_at = now() + (retry_count + 1) * interval '1 minute',
            error_message = ${String(err)},
            updated_at = now(), updated_by = ${SYSTEM}
          WHERE id = ${n.id}::bigint`;
            }
        }
    }

    // Job 3: rescue rows stuck in SENDING after a crash or restart
    @Cron(CronExpression.EVERY_5_MINUTES)
    async recoverStuck() {
        await this.prisma.$executeRaw`
      UPDATE notifications SET
        retry_count = retry_count + 1,
        status = CASE WHEN retry_count + 1 >= ${MAX_ATTEMPTS}
                      THEN 'FAILED' ELSE 'QUEUED' END,
        updated_at = now(), updated_by = ${SYSTEM}
      WHERE status = 'SENDING' AND claimed_at < now() - interval '10 minutes'`;
    }
}

@Module({
    imports: [ScheduleModule.forRoot()],
    providers: [NotificationJobs, ChannelSender, PrismaService],
})
export class NotificationJobsModule { }
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsService } from './notifications.service';

const ENDING_SOON_WINDOW_MIN = 10;
const LUNCH_ENDING_SOON_WINDOW_MIN = 5;
const COMPLETE_REMINDER_MAX_AGE_MIN = 120;
const DAY_SECONDS = 24 * 60 * 60;
const WEEK_SECONDS = 7 * DAY_SECONDS;

/**
 * Scheduled reminder notifications reusing NotificationsService and ScheduleModule.
 * Covers:
 * - Expert: Job Ending Soon, Lunch Break Ending Soon, Complete Your Job, Leave Approved
 * - Customer: Service Ending Soon (with Yes/No extension prompt)
 *
 * Uses Redis/in-memory deduplication keyed by booking/attendance + scheduled end minute
 * so reminders are never repeated on subsequent cron ticks, while still re-notifying
 * if a booking is extended to a new end time.
 */
@Injectable()
export class NotificationRemindersJob {
  private readonly logger = new Logger(NotificationRemindersJob.name);
  private running = false;

  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(NotificationsService)
    private readonly notifications: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async runReminders(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await Promise.allSettled([
        this.sendEndingSoonReminders(),
        this.sendCompleteYourJobReminders(),
        this.sendLunchBreakEndingSoonReminders(),
        this.sendLeaveApprovedNotifications(),
      ]);
    } finally {
      this.running = false;
    }
  }

  /**
   * Ongoing bookings whose effective end time (including extended_duration) is within the next 10 minutes.
   * Never fires for completed, cancelled, or non-ongoing bookings.
   */
  async sendEndingSoonReminders(): Promise<void> {
    try {
      const rows = await this.prisma.$queryRaw<{
        booking_id: string;
        user_id: string | null;
        expert_id: string | null;
        end_time: Date;
      }[]>(Prisma.sql`
        SELECT booking_id::text AS booking_id,
               user_id,
               expert_id,
               (
                 COALESCE(started_time, requested_at)
                 + COALESCE(duration, interval '0')
                 + COALESCE(extended_duration, interval '0')
               ) AS end_time
        FROM public.nest_bookings
        WHERE LOWER(TRIM(COALESCE(status_label, ''))) = 'ongoing'
          AND completed_time IS NULL
          AND (
            COALESCE(started_time, requested_at)
            + COALESCE(duration, interval '0')
            + COALESCE(extended_duration, interval '0')
          ) > NOW()
          AND (
            COALESCE(started_time, requested_at)
            + COALESCE(duration, interval '0')
            + COALESCE(extended_duration, interval '0')
          ) <= NOW() + (${ENDING_SOON_WINDOW_MIN}::int * interval '1 minute')
      `);

      for (const row of rows) {
        const endMin = Math.floor(new Date(row.end_time).getTime() / 60000);

        if (row.user_id) {
          await this.notifications.sendToCustomer(
            row.user_id,
            {
              title: 'Service Ending Soon',
              body: 'Your service is nearing its scheduled end time. Would you like to extend your service?',
              data: {
                type: 'SERVICE_ENDING_SOON',
                bookingId: row.booking_id,
                booking_id: row.booking_id,
                action: 'EXTEND_PROMPT',
                screen: 'booking_details',
              },
            },
            { key: `ending_soon:customer:${row.booking_id}:${endMin}`, ttlSeconds: DAY_SECONDS },
          );
        }

        if (row.expert_id) {
          await this.notifications.sendToExpert(
            row.expert_id,
            {
              title: 'Job Ending Soon',
              body: 'Your current job is nearing its scheduled end time.',
              data: {
                type: 'JOB_ENDING_SOON',
                bookingId: row.booking_id,
                booking_id: row.booking_id,
                expert_id: row.expert_id,
                screen: 'job_details',
              },
            },
            { key: `ending_soon:expert:${row.booking_id}:${endMin}`, ttlSeconds: DAY_SECONDS },
          );
        }
      }
    } catch (err) {
      this.logger.warn(
        `Ending-soon reminder check failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Ongoing bookings whose effective end time (including extended_duration) has passed
   * within the last 2 hours and have not yet been marked completed.
   */
  async sendCompleteYourJobReminders(): Promise<void> {
    try {
      const rows = await this.prisma.$queryRaw<{
        booking_id: string;
        expert_id: string;
        end_time: Date;
      }[]>(Prisma.sql`
        SELECT booking_id::text AS booking_id,
               expert_id,
               (
                 COALESCE(started_time, requested_at)
                 + COALESCE(duration, interval '0')
                 + COALESCE(extended_duration, interval '0')
               ) AS end_time
        FROM public.nest_bookings
        WHERE LOWER(TRIM(COALESCE(status_label, ''))) = 'ongoing'
          AND completed_time IS NULL
          AND expert_id IS NOT NULL
          AND TRIM(expert_id) <> ''
          AND (
            COALESCE(started_time, requested_at)
            + COALESCE(duration, interval '0')
            + COALESCE(extended_duration, interval '0')
          ) <= NOW()
          AND (
            COALESCE(started_time, requested_at)
            + COALESCE(duration, interval '0')
            + COALESCE(extended_duration, interval '0')
          ) >= NOW() - (${COMPLETE_REMINDER_MAX_AGE_MIN}::int * interval '1 minute')
      `);

      for (const row of rows) {
        const endMin = Math.floor(new Date(row.end_time).getTime() / 60000);
        await this.notifications.sendToExpert(
          row.expert_id,
          {
            title: 'Complete Your Job',
            body: 'Your scheduled service time has ended. Please mark the job as completed once finished.',
            data: {
              type: 'COMPLETE_YOUR_JOB',
              bookingId: row.booking_id,
              booking_id: row.booking_id,
              expert_id: row.expert_id,
              screen: 'job_details',
            },
          },
          { key: `complete_job:expert:${row.booking_id}:${endMin}`, ttlSeconds: DAY_SECONDS },
        );
      }
    } catch (err) {
      this.logger.warn(
        `Complete-your-job reminder check failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Active lunch breaks on today's IST attendance ending within the next 5 minutes.
   * Defaults break duration to 40 minutes when break_end_time is null (matching existing availability logic).
   */
  async sendLunchBreakEndingSoonReminders(): Promise<void> {
    try {
      const rows = await this.prisma.$queryRaw<{
        attendance_id: string;
        expert_id: string;
        break_end: Date;
      }[]>(Prisma.sql`
        SELECT attendance_id,
               expert_id,
               COALESCE(break_end_time, break_start_time + interval '40 minutes') AS break_end
        FROM public.expert_attendance
        WHERE attendance_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
          AND break_start_time IS NOT NULL
          AND check_out_time IS NULL
          AND expert_id IS NOT NULL
          AND TRIM(expert_id) <> ''
          AND COALESCE(break_end_time, break_start_time + interval '40 minutes') > NOW()
          AND COALESCE(break_end_time, break_start_time + interval '40 minutes')
              <= NOW() + (${LUNCH_ENDING_SOON_WINDOW_MIN}::int * interval '1 minute')
      `);

      for (const row of rows) {
        const breakEndMin = Math.floor(new Date(row.break_end).getTime() / 60000);
        await this.notifications.sendToExpert(
          row.expert_id,
          {
            title: 'Lunch Break Ending Soon',
            body: 'Your lunch break is about to finish. Please get ready for upcoming bookings.',
            data: {
              type: 'LUNCH_BREAK_ENDING_SOON',
              attendance_id: row.attendance_id,
              expert_id: row.expert_id,
              screen: 'home',
            },
          },
          { key: `lunch_ending:expert:${row.attendance_id}:${breakEndMin}`, ttlSeconds: DAY_SECONDS },
        );
      }
    } catch (err) {
      this.logger.warn(
        `Lunch-break reminder check failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Detects newly approved leaves in expertleave_request (no leave-approval API exists in this repo).
   * Polls rows approved within the last 15 minutes and deduplicates per expert + leave_date + type.
   */
  async sendLeaveApprovedNotifications(): Promise<void> {
    try {
      const rows = await this.prisma.$queryRaw<{
        expert_id: string;
        leave_date_label: string;
        leave_date_key: string;
        leave_type: string;
      }[]>(Prisma.sql`
        SELECT expert_id,
               to_char(leave_date, 'DD Mon YYYY') AS leave_date_label,
               to_char(leave_date, 'YYYY-MM-DD')  AS leave_date_key,
               COALESCE(type, '')                 AS leave_type
        FROM public.expertleave_request
        WHERE status = true
          AND expert_id IS NOT NULL
          AND TRIM(expert_id) <> ''
          AND COALESCE(approved_at, updated_at) >= NOW() - interval '15 minutes'
          AND COALESCE(approved_at, updated_at) <= NOW()
      `);

      for (const row of rows) {
        await this.notifications.sendToExpert(
          row.expert_id,
          {
            title: 'Leave Approved',
            body: `Your leave request for ${row.leave_date_label} has been approved.`,
            data: {
              type: 'LEAVE_APPROVED',
              expert_id: row.expert_id,
              leave_date: row.leave_date_key,
              screen: 'leave_requests',
            },
          },
          {
            key: `leave_approved:expert:${row.expert_id}:${row.leave_date_key}:${row.leave_type}`,
            ttlSeconds: WEEK_SECONDS,
          },
        );
      }
    } catch (err) {
      this.logger.warn(
        `Leave-approved notification check failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}

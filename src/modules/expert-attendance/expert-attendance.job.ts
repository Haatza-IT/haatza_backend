import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../database/prisma.service';
import { countLeaveDays } from './leave-count';

@Injectable()
export class ExpertAttendanceJob {
    private readonly logger = new Logger(ExpertAttendanceJob.name);

    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    // 00:30 IST. Repeats the last 3 days so a missed run is picked up; safe to re-run.
    @Cron('30 0 * * *', { timeZone: 'Asia/Kolkata' })
    async run() {
        const goLive = process.env.ATTENDANCE_START_DATE; // YYYY-MM-DD
        if (!goLive) {
            this.logger.warn('ATTENDANCE_START_DATE is not set, leave job skipped');
            return;
        }

        const days = await this.prisma.$queryRaw<{ day: string; weekday: boolean; month_end: boolean }[]>`
            SELECT d::date::text AS day,
                   EXTRACT(ISODOW FROM d) <= 5 AS weekday,
                   EXTRACT(DAY FROM d + interval '1 day') = 1 AS month_end
            FROM generate_series(
                (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 3,
                (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1,
                interval '1 day') AS d
            WHERE d::date >= ${goLive}::date
            ORDER BY 1`;

        for (const { day, weekday, month_end } of days) {
            const experts = await this.prisma.$queryRaw<{ expert_id: string }[]>`
                SELECT u.expert_id
                FROM user_masters u
                JOIN expert_masters m ON m.expert_id = u.expert_id
                WHERE u."isNestExpert" AND u.status AND u.nest_salary IS NOT NULL
                  AND u.shift_hours IS NOT NULL AND m.date_of_join <= ${day}::date`;

            for (const { expert_id } of experts) {
                try {
                    await this.processDay(expert_id, day, weekday, month_end);
                } catch (error) {
                    this.logger.error(`Leave job failed for ${expert_id} on ${day}`,
                        error instanceof Error ? error.stack : String(error));
                }
            }
        }
    }

    private async processDay(expertId: string, day: string, weekday: boolean, monthEnd: boolean) {
        await this.prisma.$transaction(async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${expertId}))`;

            // Paid leave: weekday, no attendance, fewer than 2 used this month.
            // A salary row without an attendance_id is a paid leave row.
            if (weekday) {
                await tx.$executeRaw`
                    WITH pay AS (
                        SELECT u.expert_id, u."userId" AS user_id,
                               ROUND(u.nest_salary / EXTRACT(DAY FROM
                                   date_trunc('month', ${day}::date) + interval '1 month - 1 day')::int, 2) AS amount
                        FROM user_masters u
                        WHERE u.expert_id = ${expertId}
                    )
                    INSERT INTO expert_earnings (
                        expert_id, user_id, attendance_date, base_earnings, total_earnings, net_earnings,
                        reason, status, settlement_status, created_by, updated_by
                    )
                    SELECT expert_id, user_id, ${day}::date, amount, amount, amount,
                           'salary', 'credit', 'pending', 'attendance-job', 'attendance-job'
                    FROM pay
                    WHERE NOT EXISTS (
                            SELECT 1 FROM expert_attendance
                            WHERE expert_id = ${expertId} AND attendance_date = ${day}::date)
                      AND NOT EXISTS (
                            SELECT 1 FROM expert_earnings
                            WHERE expert_id = ${expertId} AND attendance_date = ${day}::date
                              AND reason = 'salary')
                      AND (SELECT count(*) FROM expert_earnings
                            WHERE expert_id = ${expertId} AND reason = 'salary' AND attendance_id IS NULL
                              AND date_trunc('month', attendance_date) = date_trunc('month', ${day}::date)) < 2`;
            }

            const leaveDays = await countLeaveDays(tx, expertId, day);
            const newStatus = leaveDays > 2 ? 'hold' : monthEnd ? 'credit' : null;

            if (newStatus) {
                await tx.$executeRaw`
                    UPDATE expert_earnings
                    SET status = ${newStatus}, updated_by = 'attendance-job', updated_at = NOW()
                    WHERE expert_id = ${expertId} AND reason = 'attendance bonus' AND status = 'pending'
                      AND date_trunc('month', attendance_date) = date_trunc('month', ${day}::date)`;
            }
        });
    }
}
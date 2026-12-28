import { PrismaService } from '../../database/prisma.service';

export type Db = Pick<PrismaService, '$queryRaw' | '$executeRaw'>;

/**
 * Days with no attendance, from the start of the month of `until` up to `until`.
 * Days before the joining date or ATTENDANCE_START_DATE are ignored.
 */
export async function countLeaveDays(db: Db, expertId: string, until: string): Promise<number> {
    const goLive = process.env.ATTENDANCE_START_DATE;
    if (!goLive) return 0;

    const rows = await db.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total
        FROM user_masters u
        CROSS JOIN LATERAL generate_series(
            GREATEST(date_trunc('month', ${until}::date)::date, u."createdAt"::date, ${goLive}::date),
            ${until}::date,
            interval '1 day'
        ) AS d
        WHERE u.expert_id = ${expertId}
          AND NOT EXISTS (
              SELECT 1 FROM expert_attendance a
              WHERE a.expert_id = u.expert_id AND a.attendance_date = d::date
          )`;
    return rows[0]?.total ?? 0;
}
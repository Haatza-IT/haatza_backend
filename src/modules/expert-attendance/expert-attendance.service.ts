import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { CheckInDto, CheckOutDto } from './expert-attendance.schema';
import { distanceInMetres, MAX_DISTANCE_METRES } from './geo-distance';
import { countLeaveDays, Db } from './leave-count';

interface ExpertRow {
    name: string;
    salary: string | null;
    shift_hours: number | null;
    bonus: string;
}

@Injectable()
export class ExpertAttendanceService {
    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    async checkIn(dto: CheckInDto, userId: string) {
        await this.assertInsideArea(dto.area_name, dto.check_in_latitude, dto.check_in_longitude);

        return this.prisma.$transaction(async (tx) => {
            // Stops two simultaneous requests from creating two rows
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${dto.expert_id}))`;

            const expert = await this.getExpert(tx, dto.expert_id);

            const [day] = await tx.$queryRaw<{ today: string; yesterday: string }[]>`
                SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS today,
                       ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1)::text AS yesterday`;

            const existing = await tx.$queryRaw<unknown[]>`
                SELECT 1 FROM expert_attendance
                WHERE expert_id = ${dto.expert_id} AND attendance_date = ${day.today}::date
                LIMIT 1`;
            if (existing.length) throw new ConflictException('Already checked in today');

            const attendanceId = `ATT${randomUUID().replace(/-/g, '').slice(0, 24)}`;

            await tx.$executeRaw`
                INSERT INTO expert_attendance (
                    attendance_id, expert_id, attendance_date, expert_name, check_in_time,
                    check_in_location, check_in_latitude, check_in_longitude, check_in_photo,
                    area_name, status, created_by, updated_by
                ) VALUES (
                    ${attendanceId}, ${dto.expert_id}, ${day.today}::date, ${expert.name}, NOW(),
                    ${dto.check_in_location}, ${dto.check_in_latitude}::numeric,
                    ${dto.check_in_longitude}::numeric, ${dto.check_in_photo},
                    ${dto.area_name}, 'checked_in', ${userId}, ${userId}
                )`;

            // Per day salary = monthly salary / days in the current month
            const [salary] = await tx.$queryRaw<{ amount: number }[]>`
                WITH pay AS (
                    SELECT ROUND(${expert.salary}::numeric / EXTRACT(DAY FROM
                        date_trunc('month', ${day.today}::date) + interval '1 month - 1 day')::int, 2) AS amount
                )
                INSERT INTO expert_earnings (
                    expert_id, user_id, attendance_id, attendance_date, base_earnings, total_earnings,
                    net_earnings, reason, status, settlement_status, created_by, updated_by
                )
                SELECT ${dto.expert_id}, ${userId}, ${attendanceId}, ${day.today}::date, amount, amount,
                       amount, 'salary', 'pending', 'pending', ${userId}, ${userId}
                FROM pay
                RETURNING total_earnings::float8 AS amount`;

            // One attendance bonus row per month, added at the first check-in
            const bonusStatus =
                (await countLeaveDays(tx, dto.expert_id, day.yesterday)) > 2 &&
                    day.yesterday.slice(0, 7) === day.today.slice(0, 7)
                    ? 'hold'
                    : 'pending';

            await tx.$executeRaw`
                INSERT INTO expert_earnings (
                    expert_id, user_id, attendance_date, bonus_amount, total_earnings, net_earnings,
                    reason, status, settlement_status, created_by, updated_by
                )
                SELECT ${dto.expert_id}, ${userId}, ${day.today}::date, ${expert.bonus}::numeric,
                       ${expert.bonus}::numeric, ${expert.bonus}::numeric,
                       'attendance bonus', ${bonusStatus}, 'pending', ${userId}, ${userId}
                WHERE ${expert.bonus}::numeric > 0
                  AND NOT EXISTS (
                      SELECT 1 FROM expert_earnings
                      WHERE expert_id = ${dto.expert_id} AND reason = 'attendance bonus'
                        AND date_trunc('month', attendance_date) = date_trunc('month', ${day.today}::date)
                  )`;

            return {
                success: true,
                message: 'Checked in successfully',
                data: {
                    attendance_id: attendanceId,
                    attendance_date: day.today,
                    day_salary: salary.amount,
                    salary_status: 'pending',
                },
            };
        });
    }

    async checkOut(dto: CheckOutDto, expertId: string, userId: string) {
        await this.assertInsideArea(dto.area_name, dto.check_out_latitude, dto.check_out_longitude);

        return this.prisma.$transaction(async (tx) => {
            // One wallet change at a time per expert, so two wallet rows are never created
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${expertId}))`;

            const [attendance] = await tx.$queryRaw<{ checked_out: boolean; minutes: number | null }[]>`
                SELECT check_out_time IS NOT NULL AS checked_out,
                       FLOOR(EXTRACT(EPOCH FROM (NOW() - check_in_time)) / 60)::int AS minutes
                FROM expert_attendance
                WHERE attendance_id = ${dto.attendance_id} AND expert_id = ${expertId}
                FOR UPDATE`;

            if (!attendance) throw new NotFoundException('Attendance not found');
            if (attendance.checked_out) throw new ConflictException('Already checked out');
            if (attendance.minutes === null) throw new BadRequestException('Check-in time is missing');
            if (attendance.minutes > 24 * 60) {
                throw new BadRequestException('Check-out is more than 24 hours after check-in. Contact admin.');
            }

            const expert = await this.getExpert(tx, expertId);
            const minutes = attendance.minutes;
            const hours = Math.round((minutes / 60) * 100) / 100;
            const salaryStatus = minutes >= expert.shift_hours! * 60 ? 'credit' : 'hold';

            await tx.$executeRaw`
                UPDATE expert_attendance
                SET check_out_time = NOW(),
                    check_out_location = ${dto.check_out_location},
                    check_out_latitude = ${dto.check_out_latitude}::numeric,
                    check_out_longitude = ${dto.check_out_longitude}::numeric,
                    check_out_photo = ${dto.check_out_photo},
                    total_worked_minutes = ${minutes}::int,
                    total_worked_hours = ${hours}::numeric,
                    status = 'checked_out',
                    checked_out_by = ${userId},
                    updated_by = ${userId},
                    updated_at = NOW()
                WHERE attendance_id = ${dto.attendance_id}`;

            const salaryRows = await tx.$queryRaw<{ amount: string }[]>`
                UPDATE expert_earnings
                SET status = ${salaryStatus}, updated_by = ${userId}, updated_at = NOW()
                WHERE attendance_id = ${dto.attendance_id} AND reason = 'salary'
                RETURNING total_earnings::text AS amount`;

            const credited = salaryStatus === 'credit' ? (salaryRows[0]?.amount ?? '0') : '0';
            if (Number(credited) > 0) {
                await this.addToWallet(tx, expertId, credited, userId);
            }

            const [wallet] = await tx.$queryRaw<{ balance: number }[]>`
                SELECT balance::float8 AS balance FROM expert_wallet
                WHERE expert_id = ${expertId}
                LIMIT 1`;

            return {
                success: true,
                message: 'Checked out successfully',
                data: {
                    attendance_id: dto.attendance_id,
                    total_worked_minutes: minutes,
                    total_worked_hours: hours,
                    shift_hours: expert.shift_hours,
                    salary_status: salaryStatus,
                    wallet_credited: Number(credited),
                    wallet_balance: wallet?.balance ?? 0,
                },
            };
        });
    }

    /** New balance = existing balance + amount. Creates the wallet on the first credit. */
    private async addToWallet(db: Db, expertId: string, amount: string, userId: string) {
        const updated = await db.$executeRaw`
            UPDATE expert_wallet
            SET balance = balance + ${amount}::numeric, updated_by = ${userId}, updated_at = NOW()
            WHERE expert_id = ${expertId}`;

        if (updated === 0) {
            await db.$executeRaw`
                INSERT INTO expert_wallet (expert_id, balance, created_by, updated_by)
                VALUES (${expertId}, ${amount}::numeric, ${userId}, ${userId})`;
        }
    }

    private async getExpert(db: Db, expertId: string): Promise<ExpertRow> {
        const [expert] = await db.$queryRaw<ExpertRow[]>`
            SELECT u.name, u.nest_salary::text AS salary, u.shift_hours::int AS shift_hours,
                   COALESCE(u.attendance_bonus, 0)::text AS bonus
            FROM user_masters u
            WHERE u.expert_id = ${expertId} AND u."isNestExpert" AND u.status`;

        if (!expert) throw new NotFoundException('Active expert not found');
        if (!expert.salary || !expert.shift_hours) {
            throw new BadRequestException('Salary or shift not configured');
        }
        return expert;
    }

    private async assertInsideArea(areaName: string, lat: number, lon: number) {
        const [area] = await this.prisma.$queryRaw<{ latitude: number | null; longitude: number | null }[]>`
            SELECT latitude::float8 AS latitude, longitude::float8 AS longitude
            FROM area_master
            WHERE area_name = ${areaName} AND status`;

        if (!area) throw new NotFoundException('Area not found');
        if (area.latitude === null || area.longitude === null) {
            throw new BadRequestException('Area location is not configured');
        }

        const distance = distanceInMetres(area.latitude, area.longitude, lat, lon);
        if (distance > MAX_DISTANCE_METRES) {
            throw new BadRequestException(
                `You are ${Math.round(distance)} m from the area. Move within ${MAX_DISTANCE_METRES} m.`,
            );
        }
    }
}
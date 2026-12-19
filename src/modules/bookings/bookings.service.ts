import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import type { GetBookingsQueryDto } from './dto/bookings.dto';
import type { BookingListRow, BookingsListResponse } from './bookings.types';

@Injectable()
export class BookingsService {
    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    /**
     * nest_bookings.duration is a PostgreSQL `interval` column (Unsupported in Prisma),
     * and table_id is derived from the primary key booking_id, so we use parameterized raw SQL.
     */
    async getMyBookings(
        userId: string,
        query: GetBookingsQueryDto,
    ): Promise<BookingsListResponse> {
        const { page, limit } = query;
        const offset = (page - 1) * limit;

        // Ownership always comes from the verified JWT user_id, never from the client.
        const conds: Prisma.Sql[] = [Prisma.sql`user_id = ${userId}`];
        if (query.booking_date) {
            conds.push(Prisma.sql`booking_date = ${query.booking_date}::date`);
        }
        if (query.status_label) {
            conds.push(Prisma.sql`LOWER(status_label) = LOWER(${query.status_label})`);
        }
        const where = Prisma.join(conds, ' AND ');

        const [rows, countRows] = await Promise.all([
            this.prisma.$queryRaw<BookingListRow[]>(Prisma.sql`
                SELECT
                    booking_date::text AS booking_date,
                    booking_time::text AS booking_time,
                    booking_type,
                    duration::text     AS duration,
                    status_label,
                    booking_id::text   AS table_id
                FROM nest_bookings
                WHERE ${where}
                ORDER BY created_at DESC, booking_id DESC
                LIMIT ${limit} OFFSET ${offset}
            `),
            this.prisma.$queryRaw<{ total: number }[]>(Prisma.sql`
                SELECT COUNT(*)::int AS total FROM nest_bookings WHERE ${where}
            `),
        ]);

        const totalRecords = countRows[0]?.total ?? 0;
        return {
            bookings: rows,
            pagination: {
                currentPage: page,
                limit,
                totalRecords,
                totalPages: totalRecords === 0 ? 0 : Math.ceil(totalRecords / limit),
            },
        };
    }
}

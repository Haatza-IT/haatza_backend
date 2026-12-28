import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CreateUserNestBookingReviewDto } from './dto/create-user-nest-booking-review.dto';

@Injectable()
export class UserNestBookingReviewService {
    constructor(private readonly prisma: PrismaService) { }

    async create({ tableId, expertId, ...input }: CreateUserNestBookingReviewDto) {
        // Treat null or empty values as "not sent" (Prisma skips undefined fields)
        const rating = input.rating ?? undefined;
        const review = input.review || undefined;

        return this.prisma.$transaction(async (tx) => {
            // 1. tableId usually carries the booking_id; fall back to table_id
            const booking =
                (await tx.nest_bookings.findUnique({
                    where: { booking_id: tableId },
                    select: { booking_id: true, expert_id: true },
                })) ??
                (await tx.nest_bookings.findUnique({
                    where: { table_id: tableId },
                    select: { booking_id: true, expert_id: true },
                }));
            if (!booking) throw new NotFoundException('Booking not found');
            if (booking.expert_id !== expertId) {
                throw new BadRequestException('Expert does not match this booking');
            }

            // Lock the expert's row so simultaneous reviews are processed one at a time
            const experts = await tx.$queryRaw<{ expert_id: string }[]>`
        SELECT expert_id FROM user_masters WHERE expert_id = ${expertId} FOR UPDATE`;
            if (experts.length === 0) throw new NotFoundException('Expert not found');

            // 2. Save the rating and review on the booking
            await tx.nest_bookings.update({
                where: { booking_id: booking.booking_id },
                data: { rating, review, updated_at: new Date() },
            });

            // 3. Recalculate the average from all rated bookings of this expert
            const stats = await tx.nest_bookings.aggregate({
                where: { expert_id: expertId, rating: { not: null } },
                _avg: { rating: true },
            });
            const averageRating = stats._avg.rating?.toDecimalPlaces(2) ?? rating;

            // 4. Update the expert's average rating
            await tx.userMaster.updateMany({
                where: { expertId },
                data: { averageRating },
            });

            return {
                tableId,
                expertId,
                rating,
                review,
                averageRating: averageRating === undefined ? null : Number(averageRating),
            };
        });
    }
}
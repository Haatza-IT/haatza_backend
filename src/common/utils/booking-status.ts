import {
    ConflictException, ForbiddenException, NotFoundException, ParseUUIDPipe,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
    BOOKING_STATUS_BOOLEAN_MAP,
    type LifecycleBookingStatus,
} from '../../modules/nest-booking/nest-booking.types';

export const bookingIdPipe = new ParseUUIDPipe({
    exceptionFactory: () => new NotFoundException('Booking not found'),
});

/** Returns true if changed now, false if it was already in that status. */
export async function changeBookingStatus(
    prisma: PrismaService,
    bookingId: string,
    expertId: string,
    from: LifecycleBookingStatus,
    to: LifecycleBookingStatus,
    times: { arrived_at?: Date; started_time?: Date; completed_time?: Date },
    updatedBy: string,
): Promise<boolean> {
    const find = () =>
        prisma.nest_bookings.findUnique({
            where: { booking_id: bookingId },
            select: { expert_id: true, status_label: true },
        });

    const booking = await find();
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.expert_id !== expertId) {
        throw new ForbiddenException('This booking is not assigned to you');
    }

    const current = (booking.status_label ?? '').trim().toLowerCase();
    if (current === to) return false;
    if (current !== from) {
        throw new ConflictException(`Booking must be "${from}" for this action`);
    }

    const result = await prisma.nest_bookings.updateMany({
        where: {
            booking_id: bookingId,
            expert_id: expertId,
            status_label: booking.status_label,
        },
        data: {
            status: BOOKING_STATUS_BOOLEAN_MAP[to],
            status_label: to,
            updated_at: new Date(),
            updated_by: updatedBy,
            ...times,
        },
    });
    if (result.count === 1) return true;

    if (((await find())?.status_label ?? '').trim().toLowerCase() === to) return false;
    throw new ConflictException('Booking changed. Please try again');
}
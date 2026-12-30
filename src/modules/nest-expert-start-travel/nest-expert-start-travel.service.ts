import {
    ConflictException,
    ForbiddenException,
    Inject,
    Injectable,
    Logger,
    NotFoundException,
    UnprocessableEntityException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { AuthenticatedExpert, StartTravelResponse } from './nest-expert-start-travel.types';

const ON_THE_WAY = 'on the way';
const ALLOWED_FROM = ['assigned', 'reschedule', 'rescheduled'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// Calendar date in India time, as YYYY-MM-DD
const toIstDate = (value: Date): string =>
    new Date(value.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

@Injectable()
export class NestExpertStartTravelService {
    private readonly logger = new Logger(NestExpertStartTravelService.name);

    constructor(
        private readonly prisma: PrismaService,
        @Inject(NotificationsService)
        private readonly notificationsService: NotificationsService,
    ) { }

    async startTravel(
        bookingId: string,
        body: Record<string, unknown>,
        expert: AuthenticatedExpert,
    ): Promise<StartTravelResponse> {
        this.validateLocation(body);
        if (!UUID_PATTERN.test(bookingId)) {
            throw new NotFoundException('Booking not found');
        }

        const outcome = await this.prisma.$transaction(async (tx) => {
            // One request at a time per expert, so two trips cannot start together
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${expert.expertId}))`;

            const booking = await tx.nest_bookings.findUnique({
                where: { booking_id: bookingId },
                select: {
                    expert_id: true,
                    user_id: true,
                    status_label: true,
                    started_time: true,
                    booking_date: true,
                    requested_at: true,
                },
            });

            if (!booking) throw new NotFoundException('Booking not found');
            if (booking.expert_id !== expert.expertId) {
                throw new ForbiddenException('This booking is not assigned to you');
            }

            const current = (booking.status_label ?? '').trim().toLowerCase();

            // Repeated tap or retry: success, nothing changes, no duplicate push
            if (current === ON_THE_WAY) {
                return {
                    shouldNotify: false,
                    customerUserId: null,
                    response: { bookingId, status: 'ON_THE_WAY' as const },
                };
            }

            if (!ALLOWED_FROM.includes(current) || booking.started_time) {
                throw new ConflictException('Travel cannot be started for this booking');
            }

            // NEW: travel can start only on the booking date (India time)
            const today = toIstDate(new Date());
            const bookingDay = booking.booking_date
                ? booking.booking_date.toISOString().slice(0, 10)
                : booking.requested_at
                    ? toIstDate(booking.requested_at)
                    : null;
            if (bookingDay !== today) {
                throw new ConflictException('You can start travel only on the booking date.');
            }

            // NEW: expert must be checked in today and not checked out
            const attendance = await tx.$queryRaw<unknown[]>`
                SELECT 1
                FROM public.expert_attendance
                WHERE expert_id = ${expert.expertId}
                  AND attendance_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
                  AND check_in_time IS NOT NULL
                  AND check_out_time IS NULL
                LIMIT 1
            `;
            if (attendance.length === 0) {
                throw new ConflictException('Please check in before you start travel.');
            }

            // NEW: only today's trips block a new one
            const todayStart = new Date(`${today}T00:00:00+05:30`);
            const tomorrowStart = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);

            const otherTrip = await tx.nest_bookings.findFirst({
                where: {
                    expert_id: expert.expertId,
                    booking_id: { not: bookingId },
                    status_label: { equals: ON_THE_WAY, mode: 'insensitive' },
                    OR: [
                        { booking_date: new Date(`${today}T00:00:00Z`) },
                        { booking_date: null, requested_at: { gte: todayStart, lt: tomorrowStart } },
                    ],
                },
                select: { booking_id: true },
            });
            if (otherTrip) {
                throw new ConflictException('You are already travelling for another booking');
            }

            const now = new Date();
            const result = await tx.nest_bookings.updateMany({
                where: {
                    booking_id: bookingId,
                    expert_id: expert.expertId,
                    status_label: booking.status_label,
                },
                data: {
                    status: true,
                    status_label: ON_THE_WAY,
                    travel_started_at: now,
                    confirmation_done: true,
                    updated_by: expert.userId,
                    updated_at: now,
                },
            });
            if (result.count === 0) {
                throw new ConflictException('Booking changed. Please try again');
            }

            return {
                shouldNotify: true,
                customerUserId: booking.user_id,
                response: { bookingId, status: 'ON_THE_WAY' as const },
            };
        });

        // Notify the customer strictly AFTER the status update commits.
        // Missing token or FCM errors are logged (without printing any token) and never fail the API.
        if (outcome.shouldNotify) {
            await this.notifyCustomerTravelStarted(bookingId, outcome.customerUserId, expert.name);
        }

        return outcome.response;
    }

    private async notifyCustomerTravelStarted(
        bookingId: string,
        customerUserId: string | null,
        expertName: string,
    ): Promise<void> {
        if (!customerUserId) {
            this.logger.warn(`Skipping TRAVEL_STARTED push for booking=${bookingId}: missing user_id`);
            return;
        }

        try {
            const customer = await this.prisma.userMaster.findUnique({
                where: { userId: customerUserId },
                select: { fcmToken: true },
            });
            const token = customer?.fcmToken?.trim() ?? '';
            if (!token) {
                this.logger.warn(
                    `Skipping TRAVEL_STARTED push for booking=${bookingId}: customer has no fcmToken`,
                );
                return;
            }

            const body = expertName?.trim()
                ? `${expertName.trim()} is on the way for your booking.`
                : 'Your expert is on the way for your booking.';

            await this.notificationsService.sendToToken({
                token,
                title: 'Expert On The Way',
                body,
                data: {
                    bookingId,
                    type: 'TRAVEL_STARTED',
                },
            });
        } catch (err) {
            const reason = err instanceof Error ? err.message : 'Notification failed';
            this.logger.warn(`TRAVEL_STARTED push failed for booking=${bookingId}: ${reason}`);
        }
    }

    // lat and lng are only checked here; saving location comes with the location API
    private validateLocation(body: Record<string, unknown>): void {
        const lat = body?.lat;
        const lng = body?.lng;
        const valid =
            typeof lat === 'number' &&
            typeof lng === 'number' &&
            Math.abs(lat) <= 90 &&
            Math.abs(lng) <= 180;
        if (!valid) {
            throw new UnprocessableEntityException('Valid lat and lng are required');
        }
    }
}
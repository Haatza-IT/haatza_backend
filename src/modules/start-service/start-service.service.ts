import {
    ConflictException,
    ForbiddenException,
    HttpException,
    HttpStatus,
    Inject,
    Injectable,
    NotFoundException,
    UnprocessableEntityException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import Redis from 'ioredis';
import { PrismaService } from '../../database/prisma.service';
import { REDIS } from '../../common/redis/redis.module';
import { BOOKING_STATUS_BOOLEAN_MAP } from '../nest-booking/nest-booking.types';

const MAX_WRONG_OTP_ATTEMPTS = 5;
const LOCK_DURATION_SECONDS = 15 * 60; // 15 minutes

@Injectable()
export class StartServiceService {
    constructor(
        private readonly prisma: PrismaService,
        @Inject(REDIS) private readonly redis: Redis,
    ) { }

    private attemptsKey = (bookingId: string) => `start_service:otp_attempts:${bookingId}`;
    private lockKey = (bookingId: string) => `start_service:otp_lock:${bookingId}`;

    private matchesOtp(provided: string, stored: string): boolean {
        const a = Buffer.from(provided, 'utf8');
        const b = Buffer.from(stored, 'utf8');
        if (a.length !== b.length) return false;
        return crypto.timingSafeEqual(a, b);
    }

    async startService(
        bookingId: string,
        expertId: string,
        updatedBy: string,
        otp: string,
    ) {
        const findBooking = () =>
            this.prisma.nest_bookings.findUnique({
                where: { booking_id: bookingId },
                select: {
                    expert_id: true,
                    status_label: true,
                    otp: true,
                    otp_verification: true,
                },
            });

        const booking = await findBooking();
        if (!booking) {
            throw new NotFoundException('Booking not found');
        }
        if (booking.expert_id !== expertId) {
            throw new ForbiddenException('This booking is not assigned to you');
        }

        const current = (booking.status_label ?? '').trim().toLowerCase();

        // Idempotent retry: already ongoing and OTP already verified
        if (current === 'ongoing' && booking.otp_verification === true) {
            return { bookingId, status: 'ONGOING' };
        }

        if (current !== 'arrived') {
            throw new ConflictException('Booking must be "arrived" for this action');
        }

        // Never allow bypassing OTP when a booking has no stored 4-digit OTP
        const storedOtp = (booking.otp ?? '').trim();
        if (!/^\d{4}$/.test(storedOtp)) {
            throw new ConflictException('Booking does not have a valid OTP');
        }

        // Reject while booking is locked after 5 wrong OTP attempts (15 minutes)
        const isLocked = await this.redis.exists(this.lockKey(bookingId));
        if (isLocked) {
            throw new HttpException(
                'Too many wrong OTP attempts. Please try again after 15 minutes.',
                HttpStatus.TOO_MANY_REQUESTS,
            );
        }

        if (!this.matchesOtp(otp, storedOtp)) {
            const attempts = await this.redis.incr(this.attemptsKey(bookingId));
            await this.redis.expire(this.attemptsKey(bookingId), LOCK_DURATION_SECONDS, 'NX');
            if (attempts >= MAX_WRONG_OTP_ATTEMPTS) {
                await this.redis.set(this.lockKey(bookingId), '1', 'EX', LOCK_DURATION_SECONDS);
                await this.redis.del(this.attemptsKey(bookingId));
            }
            throw new UnprocessableEntityException('Invalid OTP');
        }

        const now = new Date();
        const result = await this.prisma.nest_bookings.updateMany({
            where: {
                booking_id: bookingId,
                expert_id: expertId,
                status_label: booking.status_label,
            },
            data: {
                status_label: 'ongoing',
                status: BOOKING_STATUS_BOOLEAN_MAP.ongoing,
                otp_verification: true,
                started_time: now,
                updated_at: now,
                updated_by: updatedBy,
            },
        });

        if (result.count === 1) {
            await this.redis.del(this.attemptsKey(bookingId), this.lockKey(bookingId)).catch(() => undefined);
            return { bookingId, status: 'ONGOING' };
        }

        const latest = await findBooking();
        if (
            (latest?.status_label ?? '').trim().toLowerCase() === 'ongoing' &&
            latest?.otp_verification === true
        ) {
            return { bookingId, status: 'ONGOING' };
        }

        throw new ConflictException('Booking changed. Please try again');
    }
}
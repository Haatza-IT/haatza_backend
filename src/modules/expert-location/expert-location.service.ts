import {
    ConflictException, ForbiddenException, Inject, Injectable, Logger,
    NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import Redis from 'ioredis';
import { PrismaService } from '../../database/prisma.service';
import { REDIS } from '../../common/redis/redis.module';
import { TrackingGateway } from '../tracking-socket/tracking.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { inBBox, pointInPolygon, preparePolygon } from '../../common/utils/geo.util';
import { LocationPointDto } from './dto/send-location.dto';
import { distanceMeters } from './location.utils';

const MAX_ACCURACY_M = 50;
const MAX_SPEED_MPS = 55; // about 200 km/h
const MAX_AGE_MS = 60 * 60 * 1000;
const MAX_FUTURE_MS = 60 * 1000;
const SAFETY_TTL_S = 24 * 60 * 60; // in case tracking is never ended
const AFTER_END_TTL_S = 60 * 60;

type StoredPoint = LocationPointDto & { ts: number };

// Atomic: replace the latest point only if the new one is newer
const SET_IF_NEWER = `
local cur = redis.call('GET', KEYS[1])
if cur then
  if cjson.decode(cur).ts >= tonumber(ARGV[2]) then return 0 end
  redis.call('SET', KEYS[1], ARGV[1], 'KEEPTTL')
else
  redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3])
end
return 1
`;

@Injectable()
export class ExpertLocationService {
    private readonly logger = new Logger(ExpertLocationService.name);

    constructor(
        private readonly prisma: PrismaService,
        @Inject(REDIS) private readonly redis: Redis,
        private readonly gateway: TrackingGateway,
        private readonly notifications: NotificationsService,
    ) { }

    private latestKey = (id: string) => `tracking:${id}:latest`;
    private historyKey = (id: string) => `tracking:${id}:history`;
    private outOfAreaKey = (id: string) => `tracking:${id}:out_of_area`;

    async saveLocation(bookingId: string, expertId: string, points: LocationPointDto[]) {
        const booking = await this.prisma.nest_bookings.findUnique({
            where: { booking_id: bookingId },
            select: { expert_id: true, status_label: true, society_id: true },
        });
        if (!booking) throw new NotFoundException('Booking not found');
        if (!expertId || booking.expert_id !== expertId) {
            throw new ForbiddenException('This booking is not assigned to you');
        }
        if (booking.status_label?.trim().toLowerCase() !== 'on the way') {
            throw new ConflictException('Booking is not on the way');
        }

        try {
            const { accepted, newest } = await this.storePoints(bookingId, points);
            if (newest) {
                void this.checkServiceAreaTransition(
                    bookingId,
                    expertId,
                    booking.society_id,
                    newest.lat,
                    newest.lng,
                );
            }
            return { accepted, status: 'ON_THE_WAY' };
        } catch (error) {
            this.logger.error(`Location not saved for booking ${bookingId}: ${String(error)}`);
            throw new ServiceUnavailableException('Location service is unavailable. Try again');
        }
    }

    private async storePoints(bookingId: string, points: LocationPointDto[]) {
        const raw = await this.redis.get(this.latestKey(bookingId));
        let previous: StoredPoint | null = raw ? JSON.parse(raw) : null;
        let newest: StoredPoint | null = null;
        let accepted = 0;
        const now = Date.now();

        const sorted: StoredPoint[] = points
            .map((p) => ({ ...p, ts: Date.parse(p.recordedAt) }))
            .sort((a, b) => a.ts - b.ts);

        for (const point of sorted) {
            if (point.accuracy > MAX_ACCURACY_M) continue;
            if (point.ts < now - MAX_AGE_MS || point.ts > now + MAX_FUTURE_MS) continue;
            if (previous && this.isImpossibleJump(previous, point)) continue;

            // Same timestamp is stored once, so retries are not counted again
            const added = await this.redis.hsetnx(
                this.historyKey(bookingId), String(point.ts), JSON.stringify(point),
            );
            if (!added) continue;

            accepted++;
            previous = point;
            newest = point;
        }

        if (newest) {
            // NX: never extend an expiry that is already set
            await this.redis.expire(this.historyKey(bookingId), SAFETY_TTL_S, 'NX');
            const updated = await this.redis.eval(
                SET_IF_NEWER, 1, this.latestKey(bookingId),
                JSON.stringify(newest), newest.ts, SAFETY_TTL_S,
            );
            if (updated === 1) {
                // Send the newest point to the customer's live map
                this.gateway.sendLocation(bookingId, {
                    lat: newest.lat,
                    lng: newest.lng,
                    heading: newest.heading ?? null,
                    recordedAt: newest.recordedAt,
                });
            }
        }

        return { accepted, newest };
    }

    /**
     * Reuses existing geo.util polygon helpers (preparePolygon, inBBox, pointInPolygon)
     * to check whether the expert is outside the booking's specific society polygon.
     * Sends ONE alert per inside -> outside transition. Never throws or blocks location saving.
     */
    private async checkServiceAreaTransition(
        bookingId: string,
        expertId: string,
        societyId: bigint | null,
        lat: number,
        lng: number,
    ): Promise<void> {
        if (societyId === null) return;
        try {
            const society = await this.prisma.societyMaster.findUnique({
                where: { societyId },
                select: { polygon: true, isActive: true },
            });
            if (!society?.isActive) return;

            const polygon = preparePolygon(society.polygon as unknown[]);
            if (!polygon) return;

            const isOutside = !(inBBox(lat, lng, polygon) && pointInPolygon(lat, lng, polygon.points));
            const stateKey = this.outOfAreaKey(bookingId);

            if (!isOutside) {
                // Expert is back inside this booking's society area; clear state so a future exit alerts again
                await this.redis.del(stateKey);
                return;
            }

            // Transition inside -> outside: SET NX succeeds only once while expert stays outside
            const marked = await this.redis.set(stateKey, '1', 'EX', SAFETY_TTL_S, 'NX');
            if (marked === 'OK') {
                await this.notifications.sendToExpert(expertId, {
                    title: 'Out of Serviceable Area',
                    body: 'You have moved outside your permitted service area.',
                    data: {
                        type: 'OUT_OF_SERVICEABLE_AREA',
                        bookingId,
                        booking_id: bookingId,
                        expert_id: expertId,
                        screen: 'job_details',
                    },
                });
            }
        } catch (err) {
            this.logger.warn(
                `Service area check failed for booking=${bookingId}: ${err instanceof Error ? err.message : String(err)}`,
            );
        }
    }

    /** Call from the arrived and cancel APIs. */
    async endTracking(bookingId: string, status = 'ARRIVED') {
        this.gateway.sendStatus(bookingId, status);
        await this.redis.expire(this.latestKey(bookingId), AFTER_END_TTL_S);
        await this.redis.expire(this.historyKey(bookingId), AFTER_END_TTL_S);
    }

    /** Call when a booking is reassigned to another expert. */
    async clearTracking(bookingId: string) {
        await this.redis.del(this.latestKey(bookingId), this.historyKey(bookingId));
    }

    private isImpossibleJump(a: StoredPoint, b: StoredPoint) {
        const seconds = Math.max(Math.abs(b.ts - a.ts) / 1000, 1);
        const meters = distanceMeters(a, b) - a.accuracy - b.accuracy;
        return meters / seconds > MAX_SPEED_MPS;
    }
}
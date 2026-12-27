import {
    BadRequestException,
    ConflictException,
    Inject,
    Injectable,
    Logger,
    NotFoundException,
    UnprocessableEntityException,
} from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../../database/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import { blockExtensionsSql } from "../nest-booking/extension-eligibility";
import { isExpertFree, Slot } from "./reschedule.availability";

// "confirmed" and "reschedule" are kept so bookings saved by the old code can still be moved
const RESCHEDULABLE = ["booked", "assigned", "rescheduled", "schedule", "reschedule", "confirmed"];
const RESCHEDULED_LABEL = "rescheduled";

const IST_OFFSET_MS = 330 * 60 * 1000;

interface Input {
    bookingId: string;
    expertId?: string;
    societyId: bigint;
    locality?: string;
    start: Date;
}

function buildSlot(start: Date, seconds: number): Slot & { time: Date; day: string } {
    const ist = new Date(start.getTime() + IST_OFFSET_MS);
    const day = ist.toISOString().slice(0, 10);
    const date = new Date(day);
    const time = new Date(`1970-01-01T${ist.toISOString().slice(11, 19)}Z`);
    const from = ist.getUTCHours() * 60 + ist.getUTCMinutes();

    return {
        start,
        end: new Date(start.getTime() + seconds * 1000),
        date,
        day,
        time,
        from,
        to: from + Math.ceil(seconds / 60),
    };
}

function formatIstDateTime(date: Date): { bookingDate: string; bookingTime: string } {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    }).formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const hour = get("hour") === "24" ? "00" : get("hour");
    return {
        bookingDate: `${get("year")}-${get("month")}-${get("day")}`,
        bookingTime: `${hour}:${get("minute")}`,
    };
}

@Injectable()
export class RescheduleService {
    private readonly logger = new Logger(RescheduleService.name);

    constructor(
        private readonly prisma: PrismaService,
        @Inject(NotificationsService)
        private readonly notificationsService: NotificationsService,
    ) { }

    /**
     * Fetches expert_fcm_token from public.user_masters via raw SQL (not in schema.prisma).
     * Never throws so notification lookups cannot affect the reschedule flow.
     */
    private async fetchExpertFcmToken(
        client: PrismaService | Prisma.TransactionClient,
        expertId: string | null | undefined,
    ): Promise<string> {
        const id = (expertId ?? "").trim();
        if (!id) return "";
        try {
            const rows = await client.$queryRaw<{ expert_fcm_token: string | null }[]>`
                SELECT expert_fcm_token
                FROM public.user_masters
                WHERE expert_id = ${id}
                LIMIT 1`;
            return (rows[0]?.expert_fcm_token ?? "").trim();
        } catch (err) {
            const reason = err instanceof Error ? err.message : "Lookup failed";
            this.logger.warn(`Failed to fetch expert_fcm_token for expert_id=${id}: ${reason}`);
            return "";
        }
    }

    async reschedule(input: Input) {
        const { bookingId, expertId, societyId, start } = input;
        if (start <= new Date()) throw new BadRequestException("reschedule_at must be in the future");

        const txOutcome = await this.prisma.$transaction(
            async (tx) => {
                await tx.$queryRaw`SELECT 1 FROM nest_bookings WHERE booking_id = ${bookingId}::uuid FOR UPDATE`;

                const booking = await tx.nest_bookings.findUnique({ where: { booking_id: bookingId } });
                if (!booking) throw new NotFoundException("Booking not found");

                const label = (booking.status_label ?? "").trim().toLowerCase();
                if (booking.completed_time || !RESCHEDULABLE.includes(label))
                    throw new ConflictException("This booking cannot be rescheduled");
                if (booking.started_time) throw new ConflictException("Service has already started");
                if (booking.society_id !== null && booking.society_id !== societyId)
                    throw new BadRequestException("society_id does not match the booking");
                if (expertId && booking.expert_id && expertId !== booking.expert_id)
                    throw new BadRequestException("expert_id does not match the booking");

                // Prisma can't read interval columns, so use raw SQL
                const [row] = await tx.$queryRaw<{ seconds: number }[]>`
          SELECT (EXTRACT(EPOCH FROM duration)
                + COALESCE(EXTRACT(EPOCH FROM extended_duration), 0))::int AS seconds
          FROM nest_bookings WHERE booking_id = ${bookingId}::uuid`;
                if (!row?.seconds) throw new UnprocessableEntityException("Booking has no duration");

                const slot = buildSlot(start, row.seconds);

                // Same lock key as initiate booking
                const lockKey = `society_slot|${societyId}|${slot.day}`;
                await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;

                const others = await tx.expert_society_master.findMany({
                    where: { society_id: societyId, is_active: true },
                    select: { expert_id: true },
                    orderBy: { expert_id: "asc" },
                });
                const ids = others.map((o) => o.expert_id);

                // Lock these experts in every society so no one else can take them meanwhile
                await tx.$queryRaw`
          SELECT id FROM expert_society_master
          WHERE expert_id = ANY(${ids}::text[])
          ORDER BY expert_id ASC, id ASC
          FOR UPDATE`;

                // Same expert first, then others in the society
                const candidates = new Set<string>();
                if (booking.expert_id) candidates.add(booking.expert_id);
                ids.forEach((id) => candidates.add(id));

                const free: string[] = [];
                for (const id of candidates) {
                    if (await isExpertFree(tx, id, societyId, bookingId, slot)) free.push(id);
                }

                // Paid bookings still waiting for an expert also need someone
                const [demand] = await tx.$queryRaw<{ total: number }[]>`
          SELECT count(*)::int AS total FROM nest_bookings
          WHERE society_id = ${societyId}
            AND booking_id <> ${bookingId}::uuid
            AND (expert_id IS NULL OR trim(expert_id) = '')
            AND completed_time IS NULL
            AND lower(trim(COALESCE(status_label, ''))) IN ('booked', 'assigned', 'ongoing', 'rescheduled', 'schedule', 'reschedule', 'on the way', 'arrived')
            AND requested_at < ${slot.end}::timestamptz + interval '5 minutes'
            AND requested_at + COALESCE(duration, interval '0') + COALESCE(extended_duration, interval '0')
                + interval '5 minutes' > ${slot.start}::timestamptz`;

                if (free.length <= (demand?.total ?? 0))
                    throw new ConflictException("No expert available at this time");

                const chosen = free[0];
                const oldExpertId = (booking.expert_id ?? "").trim();
                const expertChanged = chosen !== booking.expert_id;

                // Capture old expert's FCM token BEFORE updating the assignment
                const oldExpertFcmToken = await this.fetchExpertFcmToken(tx, oldExpertId);

                // Name and photo only (not used to decide availability)
                const [expert] = expertChanged
                    ? await tx.$queryRaw<{ name: string | null; photo: string | null }[]>`
              SELECT name, expert_photo AS photo FROM user_masters WHERE expert_id = ${chosen} LIMIT 1`
                    : [];

                const updated = await tx.nest_bookings.update({
                    where: { booking_id: bookingId },
                    data: {
                        requested_at: start,
                        rescheduled_at: start,
                        booking_date: slot.date,
                        booking_time: slot.time,
                        reschedule: true,
                        status: true,
                        status_label: RESCHEDULED_LABEL,
                        updated_at: new Date(),
                        ...(expertChanged && {
                            expert_id: chosen,
                            expert_name: expert?.name ?? null,
                            expert_photo: expert?.photo ?? null,
                        }),
                    },
                });

                return {
                    response: {
                        booking_id: updated.booking_id,
                        reschedule_at: updated.rescheduled_at,
                        expert_id: updated.expert_id,
                        expert_name: updated.expert_name,
                        expert_photo: updated.expert_photo,
                        expert_changed: expertChanged,
                    },
                    notification: {
                        bookingId: updated.booking_id,
                        customerUserId: updated.user_id,
                        oldExpertId,
                        newExpertId: (updated.expert_id ?? chosen ?? "").trim(),
                        oldExpertFcmToken,
                        expertChanged,
                        rescheduledAt: updated.rescheduled_at ?? start,
                    },
                };
            },
            { timeout: 15000 },
        );

        // Recalculate accept_extended strictly after commit (skip empty IDs and duplicates)
        const affectedExperts = new Set(
            [txOutcome.notification.oldExpertId, txOutcome.notification.newExpertId]
                .map((id) => (id ?? "").trim())
                .filter(Boolean),
        );
        for (const id of affectedExperts) {
            try {
                await this.prisma.$executeRaw(blockExtensionsSql(id));
            } catch (err) {
                const reason = err instanceof Error ? err.message : String(err);
                this.logger.error(`accept_extended update failed for expert=${id}: ${reason}`);
            }
        }

        // Send FCM notifications strictly AFTER the reschedule transaction has committed.
        // Any missing token or Firebase failure is logged and never fails/rolls back the reschedule.
        try {
            const { bookingDate, bookingTime } = formatIstDateTime(txOutcome.notification.rescheduledAt);
            const {
                bookingId: notifiedBookingId,
                customerUserId,
                oldExpertId,
                newExpertId,
                oldExpertFcmToken,
                expertChanged,
            } = txOutcome.notification;

            // Customer push notification for rescheduled booking (deduped by booking + target timestamp)
            if (customerUserId) {
                const reschedTs = new Date(txOutcome.notification.rescheduledAt).getTime();
                void this.notificationsService.sendToCustomer(
                    customerUserId,
                    {
                        title: "Booking Rescheduled",
                        body: `Your booking has been rescheduled to ${bookingDate} at ${bookingTime}.`,
                        data: {
                            type: "BOOKING_RESCHEDULED",
                            bookingId: notifiedBookingId,
                            booking_id: notifiedBookingId,
                            booking_date: bookingDate,
                            booking_time: bookingTime,
                            screen: "booking_details",
                        },
                    },
                    {
                        key: `booking_rescheduled:customer:${notifiedBookingId}:${reschedTs}`,
                        ttlSeconds: 7 * 24 * 60 * 60,
                    },
                );
            }

            if (!expertChanged) {
                if (oldExpertId && oldExpertFcmToken) {
                    await this.notificationsService.sendToToken({
                        token: oldExpertFcmToken,
                        title: "Booking Rescheduled",
                        body: `Your booking has been rescheduled to ${bookingDate} at ${bookingTime}. Please check your updated schedule.`,
                        data: {
                            type: "BOOKING_RESCHEDULED",
                            booking_id: notifiedBookingId,
                            expert_id: oldExpertId,
                            booking_date: bookingDate,
                            booking_time: bookingTime,
                        },
                    });
                }
            } else {
                const newExpertFcmToken = await this.fetchExpertFcmToken(this.prisma, newExpertId);

                if (oldExpertId && oldExpertFcmToken) {
                    await this.notificationsService.sendToToken({
                        token: oldExpertFcmToken,
                        title: "Booking Reassigned",
                        body: "Your previously assigned booking has been reassigned to another expert due to a scheduling conflict.",
                        data: {
                            type: "BOOKING_REASSIGNED",
                            booking_id: notifiedBookingId,
                            expert_id: oldExpertId,
                        },
                    });
                }

                if (newExpertId && newExpertFcmToken && newExpertId !== oldExpertId) {
                    await this.notificationsService.sendToToken({
                        token: newExpertFcmToken,
                        title: "New Booking Assigned",
                        body: `You have received a new booking for ${bookingDate} at ${bookingTime}. Please check your schedule.`,
                        data: {
                            type: "NEW_BOOKING_ASSIGNED",
                            booking_id: notifiedBookingId,
                            expert_id: newExpertId,
                            booking_date: bookingDate,
                            booking_time: bookingTime,
                        },
                    });
                }
            }
        } catch (err) {
            const reason = err instanceof Error ? err.message : "Notification error";
            this.logger.warn(`Post-reschedule FCM dispatch failed for booking=${bookingId}: ${reason}`);
        }

        return txOutcome.response;
    }
}
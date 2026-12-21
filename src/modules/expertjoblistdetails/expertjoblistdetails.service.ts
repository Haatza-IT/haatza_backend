import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

interface JobDetailsRow {
    booking_id: string;
    status_label: string | null;
    requested_at: Date | null;
    booking_type: string | null;
    user_name: string | null;
    user_phone_number: string | null;
    user_address: string | null;
    society_name: string | null;
    assigned_time: Date | null;
    tips: number | null;
    extended_duration: number | null; // minutes
    expert_visit_selfie: string | null;
    confirmation_done: boolean;
    reschedule: boolean;
    rescheduled_at: Date | null;
    expert_mobility_fee: number | null;
    flat_no_floor_no: string | null;
    building_tower_name: string | null;
    booking_date: string | null;
    booking_time: string | null;
    latitude: number | null; // from user_address
    longitude: number | null; // from user_address
}

@Injectable()
export class ExpertJobListDetailsService {
    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    async get(tableId: string) {
        // user_address is joined using nest_bookings.user_address_id = user_address.table_id
        const rows = await this.prisma.$queryRaw<JobDetailsRow[]>`
      SELECT b.booking_id::text AS booking_id, b.status_label, b.requested_at, b.booking_type,
             b.user_name, b.user_phone_number, b.user_address, b.society_name, b.assigned_time,
             b.tips::float8 AS tips,
             (EXTRACT(EPOCH FROM b.extended_duration) / 60)::int AS extended_duration,
             b.expert_visit_selfie, b.confirmation_done, b.reschedule, b.rescheduled_at,
             b.expert_mobility_fee::float8 AS expert_mobility_fee,
             b."flat_no/floor_no" AS flat_no_floor_no,
             b."building/tower_name" AS building_tower_name,
             b.booking_date::text AS booking_date,
             b.booking_time::text AS booking_time,
             a.latitude::float8 AS latitude,
             a.longitude::float8 AS longitude
      FROM nest_bookings b
      LEFT JOIN user_address a ON a.table_id = b.user_address_id
      WHERE b.table_id = ${tableId}::uuid
      LIMIT 1`;

        const r = rows[0];
        if (!r) throw new NotFoundException('Job not found');

        return {
            success: true,
            message: 'Job details fetched successfully',
            data: {
                bookingId: r.booking_id,
                statusLabel: r.status_label ?? '',
                requestedAt: r.requested_at?.toISOString() ?? '',
                type: r.booking_type ?? '',
                userName: r.user_name ?? '',
                userPhoneNumber: r.user_phone_number ?? '',
                address: r.user_address ?? '',
                societyName: r.society_name ?? '',
                assignedTime: r.assigned_time?.toISOString() ?? '',
                tips: r.tips ?? 0,
                extendedDuration: r.extended_duration ?? 0,
                expertVisitSelfie: r.expert_visit_selfie ?? '',
                confirmationDone: r.confirmation_done,
                reschedule: r.reschedule,
                rescheduledAt: r.rescheduled_at?.toISOString() ?? '',
                expertMobilityFee: r.expert_mobility_fee ?? 0,
                flatNoFloorNo: r.flat_no_floor_no ?? '',
                buildingTowerName: r.building_tower_name ?? '',
                bookingDate: r.booking_date ?? '',
                bookingTime: r.booking_time ?? '',
                latitude: r.latitude ?? null,
                longitude: r.longitude ?? null,
            },
        };
    }
}
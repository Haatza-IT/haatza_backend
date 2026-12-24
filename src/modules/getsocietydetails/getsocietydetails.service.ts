import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

/** TIME columns arrive as a Date on 1970-01-01 (UTC). Returns "HH:MM". */
const toHhMm = (value: Date | null) => (value ? value.toISOString().slice(11, 16) : null);

@Injectable()
export class GetSocietyDetailsService {
    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    async getSocietyDetails(societyId: string) {
        // digits only, and short enough to fit in BIGINT
        if (!/^[1-9]\d{0,17}$/.test(societyId)) {
            throw new BadRequestException({ success: false, message: 'Invalid society ID', errors: [] });
        }

        const r = await this.prisma.societyMaster.findUnique({
            where: { societyId: BigInt(societyId) },
        });
        if (!r) {
            throw new NotFoundException({ success: false, message: 'Society not found', errors: [] });
        }

        return {
            success: true,
            data: {
                society_id: r.societyId.toString(),
                table_id: r.tableId,
                name: r.name,
                slug: r.slug,
                locality: r.locality,
                city: r.city,
                state: r.state,
                pincode: r.pincode,
                address_line: r.addressLine,
                is_active: r.isActive,
                accept_booking: r.acceptBooking,
                services: r.services ?? [],
                shift_start_time: toHhMm(r.shiftStartTime),
                shift_end_time: toHhMm(r.shiftEndTime),
                polygon: r.polygon ?? [], // stored as [longitude, latitude]
                created_by: r.createdBy,
                updated_by: r.updatedBy,
                created_at: r.createdAt,
                updated_at: r.updatedAt,
            },
        };
    }
}
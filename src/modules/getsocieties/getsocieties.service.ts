import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import type { GetSocietiesQuery } from './getsocieties.schema';
import type { GetSocietiesResponse } from './getsocieties.types';

/** TIME columns arrive as a Date on 1970-01-01 (UTC). Returns "HH:MM". */
const toHhMm = (value: Date | null) => (value ? value.toISOString().slice(11, 16) : null);

@Injectable()
export class GetSocietiesService {
    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    async getSocieties(query: GetSocietiesQuery): Promise<GetSocietiesResponse> {
        const { page, limit, search, locality, city, state, pincode } = query;

        const where: Prisma.SocietyMasterWhereInput = {
            isActive: query.is_active,
            acceptBooking: query.accept_booking,
            pincode: pincode || undefined,
        };
        if (locality) where.locality = { equals: locality, mode: 'insensitive' };
        if (city) where.city = { equals: city, mode: 'insensitive' };
        if (state) where.state = { equals: state, mode: 'insensitive' };
        if (search) {
            const match = { contains: search, mode: 'insensitive' as const };
            where.OR = [{ name: match }, { slug: match }, { locality: match }, { city: match }];
        }

        const [total, rows] = await Promise.all([
            this.prisma.societyMaster.count({ where }),
            this.prisma.societyMaster.findMany({
                where,
                skip: (page - 1) * limit,
                take: limit,
                orderBy: [{ createdAt: 'desc' }, { societyId: 'desc' }],
                select: {
                    societyId: true,
                    name: true,
                    slug: true,
                    locality: true,
                    city: true,
                    state: true,
                    pincode: true,
                    addressLine: true,
                    services: true,
                    shiftStartTime: true,
                    shiftEndTime: true,
                    isActive: true,
                    acceptBooking: true,
                    createdAt: true,
                    updatedAt: true,
                },
            }),
        ]);

        return {
            success: true,
            data: rows.map((r) => ({
                society_id: r.societyId.toString(),
                name: r.name,
                slug: r.slug,
                locality: r.locality,
                city: r.city,
                state: r.state,
                pincode: r.pincode,
                address_line: r.addressLine,
                services: r.services ?? [],
                shift_start_time: toHhMm(r.shiftStartTime),
                shift_end_time: toHhMm(r.shiftEndTime),
                is_active: r.isActive,
                accept_booking: r.acceptBooking,
                created_at: r.createdAt,
                updated_at: r.updatedAt,
            })),
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit) || 1,
        };
    }
}
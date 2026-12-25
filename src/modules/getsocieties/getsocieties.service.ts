import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import type { GetSocietiesQuery } from './getsocieties.schema';
import type { GetSocietiesResponse } from './getsocieties.types';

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
                    pincode: true,
                    isActive: true,
                    acceptBooking: true,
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
                pincode: r.pincode,
                accept_booking: r.acceptBooking,
                is_active: r.isActive,
            })),
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit) || 1,
        };
    }
}
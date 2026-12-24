import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { SocietyService } from '../society/society.service';
import type { CreateSocietyInput } from './createsociety.schema';

const toTime = (value: string) => new Date(`1970-01-01T${value}:00Z`);
const fail = (message: string) => ({ success: false, message, errors: [] });
const isUniqueViolation = (err: unknown): boolean =>
    typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';

@Injectable()
export class CreateSocietyService {
    constructor(
        @Inject(PrismaService) private readonly prisma: PrismaService,
        @Inject(SocietyService) private readonly societyService: SocietyService,
    ) { }

    async createSociety(input: CreateSocietyInput) {
        if (input.shift_end_time <= input.shift_start_time) {
            throw new BadRequestException(fail('Shift end time must be later than start time'));
        }
        await this.checkLocality(input.locality);
        await this.checkName(input.name);

        let row;
        try {
            row = await this.prisma.societyMaster.create({
                data: {
                    name: input.name,
                    slug: await this.makeSlug(input.name),
                    city: input.city,
                    state: input.state,
                    pincode: input.pincode,
                    locality: input.locality,
                    addressLine: input.address_line,
                    services: input.services,
                    acceptBooking: input.accept_booking,
                    isActive: input.is_active,
                    shiftStartTime: toTime(input.shift_start_time),
                    shiftEndTime: toTime(input.shift_end_time),
                    polygon: input.polygon,
                    createdBy: input.created_by,
                    updatedBy: input.created_by,
                },
            });
        } catch (err) {
            if (isUniqueViolation(err)) {
                throw new ConflictException(fail('Society name already exists'));
            }
            throw err;
        }

        this.societyService.clearCache();

        return {
            success: true,
            data: {
                society_id: row.societyId.toString(),
                name: row.name,
                slug: row.slug,
                locality: row.locality,
                city: row.city,
                state: row.state,
                pincode: row.pincode,
                address_line: row.addressLine,
                is_active: row.isActive,
                accept_booking: row.acceptBooking,
                services: row.services,
                shift_start_time: input.shift_start_time,
                shift_end_time: input.shift_end_time,
                polygon: row.polygon,
                created_by: row.createdBy,
                created_at: row.createdAt,
            },
        };
    }

    private async checkLocality(locality: string) {
        const area = await this.prisma.areaMaster.findUnique({
            where: { areaName: locality },
            select: { areaName: true },
        });
        if (!area) throw new BadRequestException(fail(`Unknown locality: ${locality}`));
    }

    private async checkName(name: string) {
        const rows = await this.prisma.$queryRaw<unknown[]>`
      SELECT 1 FROM society_master WHERE lower(name) = lower(${name}) LIMIT 1`;
        if (rows.length) throw new ConflictException(fail('Society name already exists'));
    }

    private async makeSlug(name: string) {
        const base =
            name
                .toLowerCase()
                .replace(/['’]/g, '')
                .replace(/[^a-z0-9]+/g, '-')
                .slice(0, 150)
                .replace(/^-+|-+$/g, '') || 'society';

        for (let n = 1; ; n++) {
            const slug = n === 1 ? base : `${base}-${n}`;
            const taken = await this.prisma.societyMaster.findFirst({
                where: { slug },
                select: { societyId: true },
            });
            if (!taken) return slug;
        }
    }
}
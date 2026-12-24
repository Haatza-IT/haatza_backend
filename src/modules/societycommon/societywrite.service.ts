import {
    BadRequestException,
    ConflictException,
    Inject,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { GetSocietyDetailsService } from '../getsocietydetails/getsocietydetails.service';
import { SocietyService } from '../society/society.service';
import type { CreateSocietyInput, UpdateSocietyInput } from './societywrite.schema';

const toTime = (value: string) => new Date(`1970-01-01T${value}:00Z`);
const toHhMm = (value: Date | null) => (value ? value.toISOString().slice(11, 16) : null);
const fail = (message: string) => ({ success: false, message, errors: [] });
const isUniqueViolation = (err: unknown): boolean =>
    typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';

@Injectable()
export class SocietyWriteService {
    constructor(
        @Inject(PrismaService) private readonly prisma: PrismaService,
        @Inject(GetSocietyDetailsService) private readonly details: GetSocietyDetailsService,
        @Inject(SocietyService) private readonly societyService: SocietyService,
    ) { }

    async create(input: CreateSocietyInput, admin: string) {
        this.checkShift(input.shift_start_time, input.shift_end_time);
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
                    createdBy: admin,
                    updatedBy: admin,
                },
                select: { societyId: true },
            });
        } catch (err) {
            if (isUniqueViolation(err)) {
                throw new ConflictException(fail('Society name already exists'));
            }
            throw err;
        }

        this.societyService.clearCache();
        return this.details.getSocietyDetails(row.societyId.toString());
    }

    async update(societyId: string, input: UpdateSocietyInput, admin: string) {
        const old = await this.find(societyId);

        if (input.shift_start_time || input.shift_end_time) {
            this.checkShift(
                input.shift_start_time ?? toHhMm(old.shiftStartTime),
                input.shift_end_time ?? toHhMm(old.shiftEndTime),
            );
        }
        if (input.locality) await this.checkLocality(input.locality);

        const renamed = input.name !== undefined && input.name !== old.name;
        if (renamed) await this.checkName(input.name!, old.societyId);

        // Prisma ignores undefined, so fields that were not sent stay as they are
        try {
            await this.prisma.societyMaster.update({
                where: { societyId: old.societyId },
                data: {
                    name: input.name,
                    slug: renamed ? await this.makeSlug(input.name!, old.societyId) : undefined,
                    city: input.city,
                    state: input.state,
                    pincode: input.pincode,
                    locality: input.locality,
                    addressLine: input.address_line,
                    services: input.services,
                    acceptBooking: input.accept_booking,
                    isActive: input.is_active,
                    shiftStartTime: input.shift_start_time ? toTime(input.shift_start_time) : undefined,
                    shiftEndTime: input.shift_end_time ? toTime(input.shift_end_time) : undefined,
                    polygon: input.polygon,
                    updatedBy: admin,
                },
                select: { societyId: true },
            });
        } catch (err) {
            if (isUniqueViolation(err)) {
                throw new ConflictException(fail('Society name already exists'));
            }
            throw err;
        }

        this.societyService.clearCache();
        return this.details.getSocietyDetails(societyId);
    }

    /** Used by both on/off APIs. Changes only the given switch and the audit fields. */
    async setSwitch(
        societyId: string,
        change: { isActive: boolean } | { acceptBooking: boolean },
        admin: string,
    ) {
        const old = await this.find(societyId);
        const row = await this.prisma.societyMaster.update({
            where: { societyId: old.societyId },
            data: { ...change, updatedBy: admin },
            select: { isActive: true, acceptBooking: true, updatedBy: true, updatedAt: true },
        });

        this.societyService.clearCache();

        return {
            success: true,
            data: {
                society_id: societyId,
                is_active: row.isActive,
                accept_booking: row.acceptBooking,
                updated_by: row.updatedBy,
                updated_at: row.updatedAt,
            },
        };
    }

    private async find(societyId: string) {
        if (!/^[1-9]\d{0,17}$/.test(societyId)) {
            throw new BadRequestException(fail('Invalid society ID'));
        }
        const row = await this.prisma.societyMaster.findUnique({
            where: { societyId: BigInt(societyId) },
        });
        if (!row) throw new NotFoundException(fail('Society not found'));
        return row;
    }

    private checkShift(start: string | null, end: string | null) {
        if (!start || !end) {
            throw new BadRequestException(fail('Both shift start and end time are required'));
        }
        if (end <= start) {
            throw new BadRequestException(fail('Shift end time must be later than start time'));
        }
    }

    private async checkLocality(locality: string) {
        const area = await this.prisma.areaMaster.findUnique({
            where: { areaName: locality },
            select: { areaName: true },
        });
        if (!area) throw new BadRequestException(fail(`Unknown locality: ${locality}`));
    }

    private async checkName(name: string, ownId = 0n) {
        const rows = await this.prisma.$queryRaw<unknown[]>`
      SELECT 1 FROM society_master
      WHERE lower(name) = lower(${name}) AND society_id <> ${ownId}
      LIMIT 1`;
        if (rows.length) throw new ConflictException(fail('Society name already exists'));
    }

    private async makeSlug(name: string, ownId = 0n) {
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
                where: { slug, societyId: { not: ownId } },
                select: { societyId: true },
            });
            if (!taken) return slug;
        }
    }
}
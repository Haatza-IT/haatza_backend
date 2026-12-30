import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
    CreateNestPassBody,
    ListNestPassQuery,
    UpdateNestPassBody,
} from './getallpasses.schema';

export interface NestPassListRow {
    pass_id: string;
    area_name: string | null;
    pass_type: string | null;
    total_visits: number | null;
    price: number;
    validity_days: number | null;
    duration: string | null;
    expiry_date: Date | null;
    status: boolean;
}

export interface NestPassDetailRow extends NestPassListRow {
    table_id: string | null;
    dashboard_banner: string | null;
    pop_up_banner: string | null;
}

// Converts a date to YYYY-MM-DD in India time
const toIstDate = (date: Date) =>
    new Date(date.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);

@Injectable()
export class GetAllPassesService {
    constructor(private readonly prisma: PrismaService) { }

    async findAll({ areaName, page, limit }: ListNestPassQuery) {
        const area = areaName ?? null;
        const offset = (page - 1) * limit;

        const data = await this.prisma.$queryRaw<NestPassListRow[]>`
      SELECT pass_id, area_name, pass_type, total_visits, price::float8 AS price,
             validity_days, duration, expiry_date, status
      FROM nest_pass
      WHERE (${area}::text IS NULL OR lower(area_name) = lower(${area}::text))
      ORDER BY area_name, sequence NULLS LAST, pass_id
      LIMIT ${limit} OFFSET ${offset}`;

        const [{ total }] = await this.prisma.$queryRaw<{ total: number }[]>`
      SELECT COUNT(*)::int AS total
      FROM nest_pass
      WHERE (${area}::text IS NULL OR lower(area_name) = lower(${area}::text))`;

        return {
            success: true,
            message: 'Nest passes retrieved successfully',
            data,
            pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
        };
    }

    async findOne(passId: string) {
        return {
            success: true,
            message: 'Nest pass retrieved successfully',
            data: await this.getPass(passId),
        };
    }

    async update(passId: string, body: UpdateNestPassBody, adminEmail?: string) {
        const current = await this.getPass(passId);
        let newExpiry: string | null = null;

        if (body.expiry_date) {
            const savedDate = current.expiry_date ? toIstDate(current.expiry_date) : null;

            // Same date as saved: keep the stored value as it is
            if (body.expiry_date !== savedDate) {
                if (body.expiry_date < toIstDate(new Date())) {
                    throw new BadRequestException('expiry_date cannot be in the past');
                }
                newExpiry = `${body.expiry_date}T23:59:59+05:30`;
            }
        }

        const status = body.status ?? null;
        const updatedBy = (adminEmail || 'ADMIN').slice(0, 50);

        const [audit] = await this.prisma.$queryRaw<
            { updated_by: string; updated_at: Date }[]
        >`
      UPDATE nest_pass
      SET status = COALESCE(${status}::boolean, status),
          expiry_date = COALESCE(${newExpiry}::timestamptz, expiry_date),
          updated_by = ${updatedBy},
          updated_at = NOW()
      WHERE pass_id = ${passId}
      RETURNING updated_by, updated_at`;

        return {
            success: true,
            message: 'Nest pass updated successfully',
            data: { ...(await this.getPass(passId)), ...audit },
        };
    }

    async create(body: CreateNestPassBody) {
        // Today in India time (YYYY-MM-DD)
        const today = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
        if (body.expiry_date < today) {
            throw new BadRequestException('expiry_date cannot be in the past');
        }

        const expiry = `${body.expiry_date}T23:59:59+05:30`;
        const duration = `${body.duration} Minutes`;

        const data = await this.prisma.$transaction(async (tx) => {
            // Stops two requests from getting the same pass_id
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('nest_pass_id'))`;

            const [{ next }] = await tx.$queryRaw<{ next: number }[]>`
        SELECT (COALESCE(MAX(substring(pass_id FROM '^NP([0-9]+)')::int), 0) + 1)::int AS next
        FROM nest_pass`;
            const passId = `NP${String(next).padStart(3, '0')}`;

            const [row] = await tx.$queryRaw<Record<string, unknown>[]>`
        INSERT INTO nest_pass (
          pass_id, table_id, area_name, pass_type, total_visits, price,
          duration, validity_days, expiry_date, status,
          dashboard_banner, pop_up_banner,
          created_by, updated_by, created_at, updated_at
        ) VALUES (
          ${passId}, gen_random_uuid(), ${body.area_name}, ${body.pass_type},
          ${body.total_visits}::int, ${body.price}::numeric,
          ${duration}, ${body.validity_days}::int, ${expiry}::timestamptz,
          ${body.status}::boolean,
          ${body.dashboard_banner}, ${body.pop_up_banner},
          'ADMIN', 'ADMIN', NOW(), NOW()
        )
        RETURNING pass_id, table_id::text AS table_id, area_name, pass_type,
          total_visits, price::float8 AS price, duration, validity_days,
          expiry_date, status, dashboard_banner, pop_up_banner,
          created_by, created_at, updated_by, updated_at`;

            return row;
        });

        return { success: true, message: 'Nest pass created successfully', data };
    }

    private async getPass(passId: string): Promise<NestPassDetailRow> {
        const [pass] = await this.prisma.$queryRaw<NestPassDetailRow[]>`
      SELECT pass_id, table_id::text AS table_id, dashboard_banner, pop_up_banner,
             area_name, pass_type, total_visits, price::float8 AS price,
             validity_days, duration, expiry_date, status
      FROM nest_pass
      WHERE pass_id = ${passId}`;

        if (!pass) throw new NotFoundException('Nest pass not found');
        return pass;
    }
}
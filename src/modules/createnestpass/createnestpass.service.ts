import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CreateNestPassBody } from './createnestpass.schema';

@Injectable()
export class CreateNestPassService {
    constructor(private readonly prisma: PrismaService) { }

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
}
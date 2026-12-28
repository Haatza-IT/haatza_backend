import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CreateExpertLeaveRequestDto } from './expertleave-request.dto';

@Injectable()
export class ExpertLeaveRequestService {
    constructor(private readonly prisma: PrismaService) { }

    async create(dto: CreateExpertLeaveRequestDto) {
        const startTime = this.toTime(dto.start_time);
        const endTime = this.toTime(dto.end_time);

        if (dto.type === 'half_day') {
            if (!startTime || !endTime) {
                throw new BadRequestException('Both start_time and end_time are required for half_day leave');
            }
            if (endTime <= startTime) {
                throw new BadRequestException('end_time must be after start_time');
            }
        } else if (dto.type === 'full_day') {
            if (startTime || endTime) {
                throw new BadRequestException('start_time and end_time must not be sent for full_day leave');
            }
        } else {
            throw new BadRequestException('type must be full_day or half_day');
        }

        await this.ensureExpertExists(dto.expert_id);

        try {
            const row = await this.prisma.expertleave_request.create({
                data: {
                    expert_id: dto.expert_id,
                    expert_name: dto.expert_name,
                    area_name: dto.area_name,
                    leave_date: new Date(dto.leave_date),
                    type: dto.type,
                    start_time: startTime,
                    end_time: endTime,
                    reason: dto.reason,
                    requested_at: new Date(dto.requested_at),
                    created_by: dto.expert_id,
                    updated_by: dto.expert_id,
                },
            });

            return {
                success: true,
                message: 'Leave request submitted successfully',
                data: this.format(row),
            };
        } catch (error) {
            // P2002 = same expert_id + requested_at already saved
            if ((error as { code?: string }).code === 'P2002') {
                throw new ConflictException('This leave request is already submitted');
            }
            throw error;
        }
    }

    async findByExpert(expertId: string) {
        await this.ensureExpertExists(expertId);

        const rows = await this.prisma.expertleave_request.findMany({
            where: { expert_id: expertId },
            orderBy: { requested_at: 'desc' },
        });

        return {
            success: true,
            count: rows.length,
            data: rows.map((row) => this.format(row)),
        };
    }

    private async ensureExpertExists(expertId: string) {
        const expert = await this.prisma.userMaster.findUnique({
            where: { expertId },
            select: { expertId: true },
        });
        if (!expert) {
            throw new NotFoundException('Expert not found');
        }
    }

    // "09:30" -> Date object for a PostgreSQL TIME column
    private toTime(value?: string): Date | null {
        if (!value) return null;
        const full = value.length === 5 ? `${value}:00` : value;
        return new Date(`1970-01-01T${full}Z`);
    }

    private format(row: {
        expert_id: string;
        expert_name: string;
        area_name: string | null;
        leave_date: Date;
        type: string;
        start_time: Date | null;
        end_time: Date | null;
        reason: string | null;
        status: boolean;
        requested_at: Date;
        approved_at: Date | null;
        approved_by: string | null;
    }) {
        return {
            expert_id: row.expert_id,
            expert_name: row.expert_name,
            area_name: row.area_name,
            leave_date: row.leave_date.toISOString().slice(0, 10),
            type: row.type,
            start_time: row.start_time?.toISOString().slice(11, 19) ?? null,
            end_time: row.end_time?.toISOString().slice(11, 19) ?? null,
            reason: row.reason,
            status: row.status,
            requested_at: row.requested_at,
            approved_at: row.approved_at,
            approved_by: row.approved_by,
        };
    }
}
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CreateExpertDutySwapDto } from './create-expert-duty-swap.dto';

@Injectable()
export class ExpertDutySwapService {
    constructor(private readonly prisma: PrismaService) { }

    async create(dto: CreateExpertDutySwapDto) {
        const expert = await this.prisma.userMaster.findUnique({
            where: { expertId: dto.expertId },
        });
        if (!expert) throw new NotFoundException('Expert not found');

        const details = {
            expert_id: dto.expertId,
            from_area_id: dto.fromAreaId,
            to_area_id: dto.toAreaId,
            due_date: new Date(dto.dutyDate),
            type: dto.type,
        };

        const existing = await this.prisma.expert_duty_swap.findFirst({
            where: { ...details, status: { not: 'REJECTED' } },
        });
        if (existing) throw new ConflictException('Already submitted');

        const data = await this.prisma.expert_duty_swap.create({
            data: {
                ...details,
                reason: dto.reason,
                status: 'PENDING',
                created_by: dto.requestedBy,
            },
        });

        return { message: 'Submitted successfully', data };
    }

    async findByExpert(expertId: string) {
        const data = await this.prisma.expert_duty_swap.findMany({
            where: { expert_id: expertId },
            orderBy: { created_at: 'desc' },
        });

        return { message: 'Fetched successfully', data };
    }

    // New API
    async getExpertLocations(expertId: string) {
        const expert = await this.prisma.userMaster.findUnique({
            where: { expertId },
            select: {
                expertId: true,
                nestPrimaryLocation: true,
                nestSecondaryLocation: true,
            },
        });
        if (!expert) throw new NotFoundException('Expert not found');

        return { message: 'Fetched successfully', data: expert };
    }
}
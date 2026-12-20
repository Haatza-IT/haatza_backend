import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

@Injectable()
export class ExpertReviewService {
    constructor(private readonly prisma: PrismaService) { }

    async getExpertReview(expertId: string) {
        const trimmedExpertId = typeof expertId === 'string' ? expertId.trim() : '';
        if (!trimmedExpertId) {
            throw new BadRequestException({
                success: false,
                message: 'expertId is required',
                errors: [],
            });
        }

        // Step 1: average rating + total jobs from user_masters
        const expert = await this.prisma.userMaster.findFirst({
            where: { expertId: trimmedExpertId },
            select: { averageRating: true, totalJobs: true },
        });

        if (!expert) {
            throw new NotFoundException('Expert not found');
        }

        // Step 2: rated bookings from nest_bookings
        const bookings = await this.prisma.nest_bookings.findMany({
            where: {
                expert_id: trimmedExpertId,
                rating: { not: null },
            },
            select: {
                rating: true,
                user_name: true,
                review: true,
                locality: true,
            },
            orderBy: { completed_time: 'desc' },
        });

        return {
            averageRating: Number(expert.averageRating),
            totalJobs: expert.totalJobs,
            reviews: bookings.map((b) => ({
                rating: Number(b.rating),
                username: b.user_name,
                review: b.review,
                locality: b.locality,
            })),
        };
    }
}
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { GetExpertEarningsDto } from './get-expert-earnings.dto';

@Injectable()
export class ExpertEarningsService {
    constructor(private readonly prisma: PrismaService) { }

    async getExpertEarnings({ expertId, date }: GetExpertEarningsDto) {
        const [wallet, earnings] = await Promise.all([
            this.prisma.expert_wallet.findUnique({
                where: { expert_id: expertId },
                select: { balance: true, currency: true },
            }),
            this.prisma.expert_earnings.findMany({
                where: {
                    expert_id: expertId,
                    // attendance_date is a DATE column, so compare at UTC midnight
                    attendance_date: new Date(`${date}T00:00:00.000Z`),
                },
                select: { total_earnings: true, reason: true, status: true },
                orderBy: { created_at: 'desc' },
            }),
        ]);

        return {
            expertId,
            date,
            currentBalance: wallet ? Number(wallet.balance) : 0,
            currency: wallet?.currency ?? 'INR',
            earnings: earnings.map((e) => ({
                totalEarnings: Number(e.total_earnings),
                reason: e.reason,
                status: e.status,
            })),
        };
    }
}
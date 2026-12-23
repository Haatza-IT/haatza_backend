import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

@Injectable()
export class CheckUserWalletService {
    constructor(private readonly prisma: PrismaService) { }

    async checkUserWallet(userId: string) {
        const user = await this.prisma.userMaster.findUnique({
            where: { userId },
            select: { userId: true },
        });

        if (!user) {
            throw new NotFoundException({
                success: false,
                message: 'User not found',
                data: null,
            });
        }

        const wallet = await this.prisma.wallet.findUnique({
            where: { user_id: userId },
            select: { wallet_id: true, balance: true, currency: true, status: true },
        });

        if (!wallet) {
            return {
                success: false,
                message: 'Wallet not found for this user',
                data: null,
            };
        }

        return {
            success: wallet.status,
            message: wallet.status
                ? 'User wallet fetched successfully'
                : 'User wallet is inactive',
            data: {
                wallet_id: wallet.wallet_id,
                balance: Number(wallet.balance),
                currency: wallet.currency,
                status: wallet.status,
            },
        };
    }
}
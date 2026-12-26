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
                transactions: [],
            };
        }

        const rawTransactions = await this.prisma.wallet_transactions.findMany({
            where: { wallet_id: wallet.wallet_id },
            orderBy: { created_at: 'desc' },
            take: 10,
            select: {
                id: true,
                wallet_id: true,
                type: true,
                amount: true,
                currency: true,
                balance_before: true,
                balance_after: true,
                status: true,
                reference_id: true,
                purpose: true,
                razorpay_order_id: true,
                payment_id: true,
                payment_mode: true,
                created_at: true,
                updated_at: true,
            },
        });

        const transactions = rawTransactions.map((tx) => ({
            id: tx.id,
            wallet_id: tx.wallet_id,
            type: tx.type,
            amount: Number(tx.amount),
            currency: tx.currency,
            balance_before: Number(tx.balance_before),
            balance_after: Number(tx.balance_after),
            status: tx.status,
            reference_id: tx.reference_id,
            purpose: tx.purpose,
            razorpay_order_id: tx.razorpay_order_id,
            payment_id: tx.payment_id,
            payment_mode: tx.payment_mode,
            created_at: tx.created_at,
            updated_at: tx.updated_at,
        }));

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
                transactions,
            },
        };
    }
}
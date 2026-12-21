import {
    ConflictException,
    Injectable,
    InternalServerErrorException,
    Logger,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { randomInt } from 'crypto';
import { PrismaService } from '../../../database/prisma.service';
import { RegisterSellerDto } from './dto/register-seller.dto';

const ALREADY_SELLER = 'User is already registered as a seller';
const DIFFERENT_ACCOUNTS = 'Email and phone number belong to different accounts';
const AUDIT_USER = 'SELLER_REGISTRATION';
const BCRYPT_ROUNDS = 10;
const MAX_REFERRAL_ATTEMPTS = 5;
const REFERRAL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

@Injectable()
export class RegisterHaatzaSellerService {
    private readonly logger = new Logger(RegisterHaatzaSellerService.name);

    constructor(private readonly prisma: PrismaService) { }

    async register(dto: RegisterSellerDto) {
        const { name, email, phoneNumber } = dto;

        // Step 1: existing user (from any Haatza app) -> upgrade, never duplicate
        const existing = await this.findExistingUser(email, phoneNumber);
        if (existing) return this.upgradeToSeller(existing);

        // Step 2: brand new user
        const sellerId = await this.generateSellerId();
        const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

        // Step 3: insert (retry only if the referral code collides)
        for (let attempt = 0; attempt < MAX_REFERRAL_ATTEMPTS; attempt++) {
            const referralCode = this.generateReferralCode();
            try {
                const user = await this.prisma.userMaster.create({
                    data: {
                        name,
                        email,
                        phoneNumber,
                        password: passwordHash,
                        sellerId,
                        isSeller: true,
                        referralCode,
                        createdBy: AUDIT_USER,
                        updatedBy: AUDIT_USER,
                    },
                    select: {
                        userId: true,
                        name: true,
                        email: true,
                        phoneNumber: true,
                        sellerId: true,
                        referralCode: true,
                        isSellerOnboarded: true,
                    },
                });

                return {
                    success: true,
                    message: 'Seller registered successfully',
                    data: {
                        user_id: user.userId,
                        name: user.name,
                        email: user.email,
                        phone: user.phoneNumber,
                        sellerId: user.sellerId,
                        referral_code: user.referralCode,
                        isSellerOnboarded: user.isSellerOnboarded,
                    },
                };
            } catch (error: any) {
                if (error?.code === 'P2002') {
                    const details = JSON.stringify(error?.meta ?? '').toLowerCase();
                    // Another request created this email/phone first: upgrade that user
                    if (details.includes('email') || details.includes('phone')) {
                        const created = await this.findExistingUser(email, phoneNumber);
                        if (created) return this.upgradeToSeller(created);
                    }
                    // Referral code collision: try a new code
                    if (details.includes('referral')) continue;
                }
                this.logger.error('Seller registration failed', error?.stack ?? error);
                throw new InternalServerErrorException({
                    success: false,
                    message: 'Unable to register seller. Please try again later.',
                });
            }
        }

        throw new InternalServerErrorException({
            success: false,
            message: 'Unable to generate a unique referral code. Please try again.',
        });
    }

    /** Finds a user by email (case-insensitive) OR phone number. */
    private async findExistingUser(email: string, phoneNumber: string) {
        const rows = await this.prisma.userMaster.findMany({
            where: {
                OR: [
                    { email: { equals: email, mode: 'insensitive' } },
                    { phoneNumber },
                ],
            },
            select: {
                userId: true,
                email: true,
                phoneNumber: true,
                isSeller: true,
                sellerId: true,
                referralCode: true,
                isSellerOnboarded: true,
            },
        });

        // Exact re-check, so "_" or "%" in an email can never match someone else
        const matches = rows.filter(
            (user) =>
                user.email.toLowerCase() === email.toLowerCase() ||
                user.phoneNumber === phoneNumber,
        );

        // Email is on one account and phone on another: do not guess
        if (matches.length > 1) this.throwConflict(DIFFERENT_ACCOUNTS);

        return matches[0] ?? null;
    }

    /** Turns an existing user into a seller. Name, email, phone and password are not touched. */
    private async upgradeToSeller(user: {
        userId: string;
        isSeller: boolean;
        sellerId: string | null;
        referralCode: string;
        isSellerOnboarded: boolean;
    }) {
        if (user.isSeller) this.throwConflict(ALREADY_SELLER);

        // Keep an old seller ID if there is one, else create it
        const sellerId = user.sellerId ?? (await this.generateSellerId());

        let updatedCount: number;
        try {
            // "isSeller: false" stops two requests from upgrading the same user
            const result = await this.prisma.userMaster.updateMany({
                where: { userId: user.userId, isSeller: false },
                data: { isSeller: true, sellerId, updatedBy: AUDIT_USER },
            });
            updatedCount = result.count;
        } catch (error: any) {
            this.logger.error('Seller upgrade failed', error?.stack ?? error);
            throw new InternalServerErrorException({
                success: false,
                message: 'Unable to register seller. Please try again later.',
            });
        }

        if (updatedCount === 0) this.throwConflict(ALREADY_SELLER);

        // Personal details are not returned, because the caller is not verified
        return {
            success: true,
            message: 'Seller registered successfully',
            data: {
                user_id: user.userId,
                sellerId,
                referral_code: user.referralCode,
                isSellerOnboarded: user.isSellerOnboarded,
            },
        };
    }

    private throwConflict(message: string): never {
        throw new ConflictException({ success: false, message });
    }

    /** nextval() is atomic: two simultaneous registrations can never receive the same number. */
    private async generateSellerId(): Promise<string> {
        try {
            const rows = await this.prisma.$queryRaw<{ next_id: bigint }[]>`
        SELECT nextval('seller_id_seq') AS next_id
      `;
            return `HN${rows[0].next_id.toString()}`;
        } catch (error: any) {
            this.logger.error('Seller ID generation failed', error?.stack ?? error);
            throw new InternalServerErrorException({
                success: false,
                message: 'Unable to generate seller ID. Please try again later.',
            });
        }
    }

    /** Same shape as existing codes: "HZ" + 6 random uppercase letters/digits, e.g. HZFAGVC3 */
    private generateReferralCode(): string {
        let suffix = '';
        for (let i = 0; i < 6; i++) {
            suffix += REFERRAL_CHARS[randomInt(REFERRAL_CHARS.length)];
        }
        return `HZ${suffix}`;
    }
}
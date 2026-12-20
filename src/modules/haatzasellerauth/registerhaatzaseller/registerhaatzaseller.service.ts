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

const ALREADY_REGISTERED = 'Email or phone number already registered';
const BCRYPT_ROUNDS = 10;
const MAX_REFERRAL_ATTEMPTS = 5;
const REFERRAL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

@Injectable()
export class RegisterHaatzaSellerService {
    private readonly logger = new Logger(RegisterHaatzaSellerService.name);

    constructor(private readonly prisma: PrismaService) { }

    async register(dto: RegisterSellerDto) {
        const { name, email, phoneNumber } = dto;

        // Step 1: email and phone are checked independently (OR); email is case-insensitive
        const existing = await this.prisma.userMaster.findFirst({
            where: {
                OR: [
                    { email: { equals: email, mode: 'insensitive' } },
                    { phoneNumber },
                ],
            },
            select: { userId: true },
        });
        if (existing) this.throwAlreadyRegistered();

        // Step 2: concurrency-safe seller ID from a Postgres sequence
        const sellerId = await this.generateSellerId();

        const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

        // Step 3: insert (retry only if the referral code collides with another user's)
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
                        createdBy: 'SELLER_REGISTRATION',
                        updatedBy: 'SELLER_REGISTRATION',
                    },
                    select: {
                        userId: true,
                        name: true,
                        email: true,
                        phoneNumber: true,
                        sellerId: true,
                        referralCode: true,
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
                    },
                };
            } catch (error: any) {
                if (error?.code === 'P2002') {
                    const target = JSON.stringify(error?.meta?.target ?? '').toLowerCase();
                    // Race condition: another request registered the same email/phone first
                    if (target.includes('email') || target.includes('phone')) {
                        this.throwAlreadyRegistered();
                    }
                    // Referral code collision -> generate a new code and retry
                    if (target.includes('referral')) continue;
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

    private throwAlreadyRegistered(): never {
        throw new ConflictException({ success: false, message: ALREADY_REGISTERED });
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
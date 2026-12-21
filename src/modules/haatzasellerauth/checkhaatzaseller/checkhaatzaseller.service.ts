import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';

@Injectable()
export class CheckHaatzaSellerService {
    private readonly logger = new Logger(CheckHaatzaSellerService.name);

    constructor(private readonly prisma: PrismaService) { }

    async checkEmail(email: string) {
        try {
            const users = await this.prisma.userMaster.findMany({
                where: { email: { equals: email, mode: 'insensitive' } },
                select: { email: true, isSeller: true },
            });
            // Exact re-check, so "_" or "%" in an email can never match someone else
            const matches = users.filter(
                (user) => user.email.toLowerCase() === email.toLowerCase(),
            );
            return this.buildResponse(matches[0] ?? null);
        } catch (error: any) {
            this.handleError('Email existence check failed', error);
        }
    }

    async checkPhone(phoneNumber: string) {
        try {
            const user = await this.prisma.userMaster.findFirst({
                where: { phoneNumber },
                select: { isSeller: true },
            });
            return this.buildResponse(user);
        } catch (error: any) {
            this.handleError('Phone existence check failed', error);
        }
    }

    private buildResponse(user: { isSeller: boolean } | null) {
        if (!user) {
            return { success: true, message: 'User does not exist' };
        }
        return {
            success: true,
            message: 'User already exists',
            isSeller: user.isSeller,
        };
    }

    private handleError(context: string, error: any): never {
        this.logger.error(context, error?.stack ?? error);
        throw new InternalServerErrorException({
            success: false,
            message: 'Unable to check user. Please try again later.',
        });
    }
}
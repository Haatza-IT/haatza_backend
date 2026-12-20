import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';

@Injectable()
export class CheckHaatzaSellerService {
    private readonly logger = new Logger(CheckHaatzaSellerService.name);

    constructor(private readonly prisma: PrismaService) { }

    async checkEmail(email: string) {
        try {
            const user = await this.prisma.userMaster.findFirst({
                where: { email: { equals: email, mode: 'insensitive' } },
                select: { userId: true },
            });
            return this.buildResponse(!!user);
        } catch (error: any) {
            this.handleError('Email existence check failed', error);
        }
    }

    async checkPhone(phoneNumber: string) {
        try {
            const user = await this.prisma.userMaster.findFirst({
                where: { phoneNumber },
                select: { userId: true },
            });
            return this.buildResponse(!!user);
        } catch (error: any) {
            this.handleError('Phone existence check failed', error);
        }
    }

    private buildResponse(exists: boolean) {
        return {
            success: true,
            message: exists ? 'User already exists' : 'User does not exist',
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
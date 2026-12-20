import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { CheckSellerDto } from './dto/check-seller.dto';

@Injectable()
export class CheckHaatzaSellerService {
    private readonly logger = new Logger(CheckHaatzaSellerService.name);

    constructor(private readonly prisma: PrismaService) { }

    async check(dto: CheckSellerDto) {
        const { email, phoneNumber } = dto;

        try {
            const [emailUser, phoneUser] = await Promise.all([
                this.prisma.userMaster.findFirst({
                    where: { email: { equals: email, mode: 'insensitive' } },
                    select: { userId: true },
                }),
                this.prisma.userMaster.findFirst({
                    where: { phoneNumber },
                    select: { userId: true },
                }),
            ]);

            const exists = !!emailUser || !!phoneUser;

            return {
                success: true,
                message: exists ? 'User already exists' : 'User does not exist',
            };
        } catch (error: any) {
            this.logger.error('Seller existence check failed', error?.stack ?? error);
            throw new InternalServerErrorException({
                success: false,
                message: 'Unable to check user. Please try again later.',
            });
        }
    }
}
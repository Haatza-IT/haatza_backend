import { Body, Controller, HttpCode, Post, Req, UnprocessableEntityException, UseGuards } from '@nestjs/common';
import { MemberAuthGuard } from '../../common/guards/member-auth.guard';
import { PrismaService } from '../../database/prisma.service';

@Controller('devices')
export class CustomerDevicesController {
    constructor(private readonly prisma: PrismaService) { }

    @Post()
    @HttpCode(200)
    @UseGuards(MemberAuthGuard)
    async save(
        @Body() body: Record<string, unknown>,
        @Req() req: { memberUserId: string },
    ) {
        const token = typeof body?.token === 'string' ? body.token.trim() : '';
        const platform = body?.platform;
        if (!token || (platform !== 'android' && platform !== 'ios')) {
            throw new UnprocessableEntityException('token and platform (android or ios) are required');
        }

        await this.prisma.userMaster.update({
            where: { userId: req.memberUserId },
            data: { fcmToken: token, updatedBy: req.memberUserId },
        });
        return { saved: true };
    }
}
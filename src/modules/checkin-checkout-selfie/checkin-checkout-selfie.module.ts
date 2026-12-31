import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { CheckinCheckoutSelfieController } from './checkin-checkout-selfie.controller';
import { CheckinCheckoutSelfieService } from './checkin-checkout-selfie.service';

@Module({
    imports: [PrismaModule, AuthModule], // ExpertAuthGuard needs AuthService
    controllers: [CheckinCheckoutSelfieController],
    providers: [CheckinCheckoutSelfieService],
})
export class CheckinCheckoutSelfieModule { }
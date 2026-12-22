import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { SellerDashboardController } from './sellerdashboard.controller';
import { SellerDashboardService } from './sellerdashboard.service';

@Module({
    imports: [PrismaModule],
    controllers: [SellerDashboardController],
    providers: [SellerDashboardService],
})
export class SellerDashboardModule { }
import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { SellerAuthGuard } from '../../common/guards/seller-auth.guard';
import { SellerDashboardService } from './sellerdashboard.service';

@Controller('sellerdashboard')
@UseGuards(SellerAuthGuard)
export class SellerDashboardController {
    constructor(private readonly service: SellerDashboardService) { }

    @Get()
    async getDashboard(@Req() req: any) {
        // Identity comes only from what the guard attached, never from the frontend
        const data = await this.service.getDashboard(req.seller ?? req.user);
        return {
            success: true,
            message: 'Seller dashboard fetched successfully',
            data,
        };
    }
}
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { ExpertDutySwapController } from './expert-duty-swap.controller';
import { ExpertDutySwapService } from './expert-duty-swap.service';

@Module({
    imports: [PrismaModule],
    controllers: [ExpertDutySwapController],
    providers: [ExpertDutySwapService],
})
export class ExpertDutySwapModule { }

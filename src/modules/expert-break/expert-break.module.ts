import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { ExpertBreakController } from './expert-break.controller';
import { ExpertBreakService } from './expert-break.service';

@Module({
    imports: [PrismaModule],
    controllers: [ExpertBreakController],
    providers: [ExpertBreakService],
})
export class ExpertBreakModule { }
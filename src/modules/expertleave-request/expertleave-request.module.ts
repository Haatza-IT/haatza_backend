import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { ExpertLeaveRequestController } from './expertleave-request.controller';
import { ExpertLeaveRequestService } from './expertleave-request.service';

@Module({
    imports: [PrismaModule],
    controllers: [ExpertLeaveRequestController],
    providers: [ExpertLeaveRequestService],
})
export class ExpertLeaveRequestModule { }
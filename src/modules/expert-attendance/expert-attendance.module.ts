import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ExpertAttendanceController } from './expert-attendance.controller';
import { ExpertAttendanceJob } from './expert-attendance.job';
import { ExpertAttendanceService } from './expert-attendance.service';

@Module({
    imports: [AuthModule], // ExpertAuthGuard needs AuthService
    controllers: [ExpertAttendanceController],
    providers: [ExpertAttendanceService, ExpertAttendanceJob],
})
export class ExpertAttendanceModule { }
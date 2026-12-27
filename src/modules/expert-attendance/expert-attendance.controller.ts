import { Body, Controller, ForbiddenException, Inject, Post, Req, UseGuards } from '@nestjs/common';
import { ExpertAuthGuard } from '../../common/guards/expert-auth.guard';
import type { AuthenticatedExpertRequest } from '../../common/guards/expert-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { checkInSchema, checkOutSchema } from './expert-attendance.schema';
import type { CheckInDto, CheckOutDto } from './expert-attendance.schema';
import { ExpertAttendanceService } from './expert-attendance.service';

@Controller('expert-attendance')
@UseGuards(ExpertAuthGuard)
export class ExpertAttendanceController {
    constructor(@Inject(ExpertAttendanceService) private readonly service: ExpertAttendanceService) { }

    @Post('check-in')
    checkIn(
        @Body(new ZodValidationPipe(checkInSchema)) body: CheckInDto,
        @Req() req: AuthenticatedExpertRequest,
    ) {
        if (body.expert_id !== req.expert!.expertId) {
            throw new ForbiddenException('You can only check in for yourself');
        }
        return this.service.checkIn(body, req.expert!.userId);
    }

    @Post('check-out')
    checkOut(
        @Body(new ZodValidationPipe(checkOutSchema)) body: CheckOutDto,
        @Req() req: AuthenticatedExpertRequest,
    ) {
        return this.service.checkOut(body, req.expert!.expertId, req.expert!.userId);
    }
}
import type { } from 'multer';
import { Body, Controller, Post, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ExpertAuthGuard } from '../../common/guards/expert-auth.guard';
import type { AuthenticatedExpertRequest } from '../../common/guards/expert-auth.guard';
import { CheckinCheckoutSelfieService, MAX_SELFIE_BYTES } from './checkin-checkout-selfie.service';

@Controller('expert-attendance')
@UseGuards(ExpertAuthGuard)
export class CheckinCheckoutSelfieController {
    constructor(private readonly service: CheckinCheckoutSelfieService) { }

    @Post('selfie')
    @UseInterceptors(FileInterceptor('selfie', { limits: { fileSize: MAX_SELFIE_BYTES, files: 1 } }))
    upload(
        @Body('type') type: string,
        @Body('attendance_id') attendanceId: string,
        @UploadedFile() file: Express.Multer.File,
        @Req() req: AuthenticatedExpertRequest,
    ) {
        return this.service.upload(req.expert!.expertId, type, attendanceId, file);
    }
}
import type {} from 'multer';
import {
    Controller, HttpCode, HttpStatus, Param, Post, Req,
    UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ExpertAuthGuard } from '../../common/guards/expert-auth.guard';
import type { AuthenticatedExpertRequest } from '../../common/guards/expert-auth.guard';
import { bookingIdPipe } from '../../common/utils/booking-status';
import { MAX_SELFIE_BYTES, VisitSelfieService } from './visit-selfie.service';

@Controller('bookings')
export class VisitSelfieController {
    constructor(private readonly service: VisitSelfieService) { }

    @Post(':id/visit-selfie')
    @HttpCode(HttpStatus.OK)
    @UseGuards(ExpertAuthGuard)
    @UseInterceptors(
        FileInterceptor('selfie', { limits: { fileSize: MAX_SELFIE_BYTES, files: 1 } }),
    )
    upload(
        @Param('id', bookingIdPipe) bookingId: string,
        @UploadedFile() file: Express.Multer.File | undefined,
        @Req() req: AuthenticatedExpertRequest,
    ) {
        return this.service.upload(
            bookingId,
            req.expert!.expertId,
            req.expert!.userId,
            file,
        );
    }
}
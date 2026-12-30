import {
    Controller,
    Post,
    UploadedFile,
    UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { UploadMediaService, UploadedImage } from './uploadmedia.service';

@Controller()
export class UploadMediaController {
    constructor(private readonly service: UploadMediaService) { }

    @Post('uploadmedia')
    @UseInterceptors(
        FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }),
    )
    upload(@UploadedFile() file: UploadedImage | undefined) {
        return this.service.upload(file);
    }
}
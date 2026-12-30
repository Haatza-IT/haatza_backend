import { Module } from '@nestjs/common';
import { UploadMediaController } from './uploadmedia.controller';
import { UploadMediaService } from './uploadmedia.service';

@Module({
    controllers: [UploadMediaController],
    providers: [UploadMediaService],
})
export class UploadMediaModule { }
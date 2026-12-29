import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { NestPassController } from './nestpass.controller';
import { NestPassService } from './nestpass.service';

@Module({
    imports: [PrismaModule],
    controllers: [NestPassController],
    providers: [NestPassService],
})
export class NestPassModule { }
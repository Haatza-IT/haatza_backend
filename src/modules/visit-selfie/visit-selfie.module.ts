import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { VisitSelfieController } from './visit-selfie.controller';
import { VisitSelfieService } from './visit-selfie.service';

@Module({
    imports: [PrismaModule],
    controllers: [VisitSelfieController],
    providers: [VisitSelfieService],
})
export class VisitSelfieModule { }
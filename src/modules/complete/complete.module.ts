import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { CompleteController } from './complete.controller';
import { CompleteService } from './complete.service';

@Module({
    imports: [PrismaModule],
    controllers: [CompleteController],
    providers: [CompleteService],
})
export class CompleteModule { }
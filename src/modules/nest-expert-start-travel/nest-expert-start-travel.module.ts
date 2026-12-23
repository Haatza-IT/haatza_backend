import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { NestExpertStartTravelController } from './nest-expert-start-travel.controller';
import { NestExpertStartTravelService } from './nest-expert-start-travel.service';

@Module({
    imports: [PrismaModule],
    controllers: [NestExpertStartTravelController],
    providers: [NestExpertStartTravelService],
})
export class NestExpertStartTravelModule { }
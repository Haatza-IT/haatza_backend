import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { GetAllPassUsageController } from './getallpassusage.controller';
import { GetAllPassUsageService } from './getallpassusage.service';

@Module({
    imports: [PrismaModule],
    controllers: [GetAllPassUsageController],
    providers: [GetAllPassUsageService],
})
export class GetAllPassUsageModule { }
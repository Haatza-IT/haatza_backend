import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { StartServiceController } from './start-service.controller';
import { StartServiceService } from './start-service.service';

@Module({
    imports: [PrismaModule],
    controllers: [StartServiceController],
    providers: [StartServiceService],
})
export class StartServiceModule { }
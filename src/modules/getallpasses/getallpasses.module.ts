import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { GetAllPassesController } from './getallpasses.controller';
import { GetAllPassesService } from './getallpasses.service';

@Module({
    imports: [PrismaModule],
    controllers: [GetAllPassesController],
    providers: [GetAllPassesService],
})
export class GetAllPassesModule { }
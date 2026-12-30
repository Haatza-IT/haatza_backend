import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { CreateNestPassController } from './createnestpass.controller';
import { CreateNestPassService } from './createnestpass.service';

@Module({
    imports: [PrismaModule],
    controllers: [CreateNestPassController],
    providers: [CreateNestPassService],
})
export class CreateNestPassModule { }
import { Module } from '@nestjs/common';
import { SocietyModule } from '../society/society.module';
import { CreateSocietyController } from './createsociety.controller';
import { CreateSocietyService } from './createsociety.service';

@Module({
    imports: [SocietyModule],
    controllers: [CreateSocietyController],
    providers: [CreateSocietyService],
})
export class CreateSocietyModule { }
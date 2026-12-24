import { Module } from '@nestjs/common';
import { GetSocietyDetailsModule } from '../getsocietydetails/getsocietydetails.module';
import { SocietyModule } from '../society/society.module';
import { SocietyWriteService } from '../societycommon/societywrite.service';
import { UpdateSocietyController } from './updatesociety.controller';

@Module({
    imports: [GetSocietyDetailsModule, SocietyModule],
    controllers: [UpdateSocietyController],
    providers: [SocietyWriteService],
})
export class UpdateSocietyModule { }

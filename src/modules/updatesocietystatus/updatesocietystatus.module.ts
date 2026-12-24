import { Module } from '@nestjs/common';
import { GetSocietyDetailsModule } from '../getsocietydetails/getsocietydetails.module';
import { SocietyModule } from '../society/society.module';
import { SocietyWriteService } from '../societycommon/societywrite.service';
import { UpdateSocietyStatusController } from './updatesocietystatus.controller';

@Module({
    imports: [GetSocietyDetailsModule, SocietyModule],
    controllers: [UpdateSocietyStatusController],
    providers: [SocietyWriteService],
})
export class UpdateSocietyStatusModule { }
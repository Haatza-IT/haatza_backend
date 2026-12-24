import { Module } from '@nestjs/common';
import { GetSocietyDetailsModule } from '../getsocietydetails/getsocietydetails.module';
import { SocietyModule } from '../society/society.module';
import { SocietyWriteService } from '../societycommon/societywrite.service';
import { UpdateSocietyBookingStatusController } from './updatesocietybookingstatus.controller';

@Module({
    imports: [GetSocietyDetailsModule, SocietyModule],
    controllers: [UpdateSocietyBookingStatusController],
    providers: [SocietyWriteService],
})
export class UpdateSocietyBookingStatusModule { }
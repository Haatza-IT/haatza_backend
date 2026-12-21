import { Module } from '@nestjs/common';
import { UserPassBookingDetailsController } from './userpassbookingdetails.controller';
import { UserPassBookingDetailsService } from './userpassbookingdetails.service';

@Module({
    controllers: [UserPassBookingDetailsController],
    providers: [UserPassBookingDetailsService],
})
export class UserPassBookingDetailsModule { }
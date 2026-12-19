import { Module } from '@nestjs/common';
import { NestBookingDetailsController } from './nestbooking-details.controller';
import { NestBookingDetailsService } from './nestbooking-details.service';

@Module({
    controllers: [NestBookingDetailsController],
    providers: [NestBookingDetailsService],
})
export class NestBookingDetailsModule { }
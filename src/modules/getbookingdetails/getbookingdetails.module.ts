import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { GetBookingsModule } from '../getbookings/getbookings.module';
import { GetBookingDetailsController } from './getbookingdetails.controller';
import { GetBookingDetailsService } from './getbookingdetails.service';

@Module({
    imports: [AuthModule, GetBookingsModule],
    controllers: [GetBookingDetailsController],
    providers: [GetBookingDetailsService],
})
export class GetBookingDetailsModule { }
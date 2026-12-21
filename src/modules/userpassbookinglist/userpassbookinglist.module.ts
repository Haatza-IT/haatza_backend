import { Module } from '@nestjs/common';
import { UserPassBookingListController } from './userpassbookinglist.controller';
import { UserPassBookingListService } from './userpassbookinglist.service';

@Module({
    controllers: [UserPassBookingListController],
    providers: [UserPassBookingListService],
})
export class UserPassBookingListModule { }
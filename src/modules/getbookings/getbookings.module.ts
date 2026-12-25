import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module'; // needed by AdminAuthGuard
import { GetBookingsController } from './getbookings.controller';
import { GetBookingsService } from './getbookings.service';

@Module({
    imports: [AuthModule],
    controllers: [GetBookingsController],
    providers: [GetBookingsService],
    exports: [GetBookingsService],
})
export class GetBookingsModule { }
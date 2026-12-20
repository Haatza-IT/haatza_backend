import {
    Controller,
    Get,
    Query,
    UsePipes,
    ValidationPipe,
} from '@nestjs/common';
import { Throttle, seconds } from '@nestjs/throttler';
import { CheckSellerDto } from './dto/check-seller.dto';
import { CheckHaatzaSellerService } from './checkhaatzaseller.service';

@Controller('seller')
@UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
export class CheckHaatzaSellerController {
    constructor(private readonly service: CheckHaatzaSellerService) { }

    // GET /seller/checkhaatzaseller?email=...&phoneNumber=...
    @Get('checkhaatzaseller')
    @Throttle({ default: { limit: 10, ttl: seconds(60) } })
    check(@Query() dto: CheckSellerDto) {
        return this.service.check(dto);
    }
}
import {
    Body,
    Controller,
    HttpCode,
    HttpStatus,
    Post,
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

    // POST /seller/checkhaatzaseller
    @Post('checkhaatzaseller')
    @HttpCode(HttpStatus.OK)
    @Throttle({ default: { limit: 10, ttl: seconds(60) } })
    check(@Body() dto: CheckSellerDto) {
        return this.service.check(dto);
    }
}
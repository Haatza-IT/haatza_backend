import {
    Controller,
    Get,
    Query,
    UsePipes,
    ValidationPipe,
} from '@nestjs/common';
import { Throttle, seconds } from '@nestjs/throttler';
import { CheckSellerEmailDto } from './dto/check-seller-email.dto';
import { CheckSellerPhoneDto } from './dto/check-seller-phone.dto';
import { CheckHaatzaSellerService } from './checkhaatzaseller.service';

@Controller('seller/checkhaatzaseller')
@UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
export class CheckHaatzaSellerController {
    constructor(private readonly service: CheckHaatzaSellerService) { }

    // GET /seller/checkhaatzaseller/email?email=...
    @Get('email')
    @Throttle({ default: { limit: 10, ttl: seconds(60) } })
    checkEmail(@Query() dto: CheckSellerEmailDto) {
        return this.service.checkEmail(dto.email);
    }

    // GET /seller/checkhaatzaseller/phone?phoneNumber=...
    @Get('phone')
    @Throttle({ default: { limit: 10, ttl: seconds(60) } })
    checkPhone(@Query() dto: CheckSellerPhoneDto) {
        return this.service.checkPhone(dto.phoneNumber);
    }
}
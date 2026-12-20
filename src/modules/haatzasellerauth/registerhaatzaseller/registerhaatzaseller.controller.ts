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
import { RegisterSellerDto } from './dto/register-seller.dto';
import { RegisterHaatzaSellerService } from './registerhaatzaseller.service';

@Controller('seller')
// Validation is scoped to this controller only, so other APIs are unaffected
@UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
export class RegisterHaatzaSellerController {
    constructor(private readonly service: RegisterHaatzaSellerService) { }

    // POST /seller/register  (5 requests / minute / IP)
    @Post('register')
    @HttpCode(HttpStatus.CREATED)
    @Throttle({ default: { limit: 5, ttl: seconds(60) } })
    register(@Body() dto: RegisterSellerDto) {
        return this.service.register(dto);
    }
}
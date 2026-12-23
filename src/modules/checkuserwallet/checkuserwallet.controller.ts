import {
    BadRequestException,
    Controller,
    Get,
    Query,
    ValidationPipe,
} from '@nestjs/common';
import { CheckUserWalletService } from './checkuserwallet.service';
import { CheckUserWalletDto } from './dto/checkuserwallet.dto';

// The route assumes the app calls app.setGlobalPrefix('api').
@Controller('checkuserwallet')
export class CheckUserWalletController {
    constructor(private readonly service: CheckUserWalletService) { }

    @Get()
    checkUserWallet(
        @Query(
            new ValidationPipe({
                transform: true,
                whitelist: true,
                exceptionFactory: () =>
                    new BadRequestException({
                        success: false,
                        message: 'user_id is required and must be a single string',
                        data: null,
                    }),
            }),
        )
        query: CheckUserWalletDto,
    ) {
        return this.service.checkUserWallet(query.user_id);
    }
}
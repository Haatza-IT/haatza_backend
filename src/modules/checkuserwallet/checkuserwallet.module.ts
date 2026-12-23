import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { CheckUserWalletController } from './checkuserwallet.controller';
import { CheckUserWalletService } from './checkuserwallet.service';

@Module({
    imports: [PrismaModule],
    controllers: [CheckUserWalletController],
    providers: [CheckUserWalletService],
})
export class CheckUserWalletModule { }
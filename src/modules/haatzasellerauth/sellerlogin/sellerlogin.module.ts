import { Module } from '@nestjs/common';
import { SellerLoginController } from './sellerlogin.controller';
import { SellerLoginService } from './sellerlogin.service';

// PrismaModule is @Global().
@Module({
  controllers: [SellerLoginController],
  providers: [SellerLoginService],
  exports: [SellerLoginService],
})
export class SellerLoginModule {}

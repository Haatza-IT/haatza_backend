import { Module } from '@nestjs/common';
import { VerifyHaatzaSellerController } from './verifyhaatzaseller.controller';
import { VerifyHaatzaSellerService } from './verifyhaatzaseller.service';

// PrismaModule is @Global().
@Module({
  controllers: [VerifyHaatzaSellerController],
  providers: [VerifyHaatzaSellerService],
  exports: [VerifyHaatzaSellerService],
})
export class VerifyHaatzaSellerModule {}

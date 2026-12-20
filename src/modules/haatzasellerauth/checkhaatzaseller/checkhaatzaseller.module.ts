import { Module } from '@nestjs/common';
import { CheckHaatzaSellerController } from './checkhaatzaseller.controller';
import { CheckHaatzaSellerService } from './checkhaatzaseller.service';

@Module({
    controllers: [CheckHaatzaSellerController],
    providers: [CheckHaatzaSellerService],
})
export class CheckHaatzaSellerModule { }
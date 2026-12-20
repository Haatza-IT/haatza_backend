import { Module } from '@nestjs/common';
import { RegisterHaatzaSellerController } from './registerhaatzaseller.controller';
import { RegisterHaatzaSellerService } from './registerhaatzaseller.service';

// PrismaModule is not imported here: it is expected to be global/exported as in the other modules.
// If PrismaModule is NOT @Global(), add `imports: [PrismaModule]`.
@Module({
    controllers: [RegisterHaatzaSellerController],
    providers: [RegisterHaatzaSellerService],
})
export class RegisterHaatzaSellerModule { }
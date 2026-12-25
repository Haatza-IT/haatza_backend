import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { GetAvailableExpertsController } from './getavailableexperts.controller';
import { GetAvailableExpertsService } from './getavailableexperts.service';

@Module({
  imports: [AuthModule],
  controllers: [GetAvailableExpertsController],
  providers: [GetAvailableExpertsService],
  exports: [GetAvailableExpertsService],
})
export class GetAvailableExpertsModule {}
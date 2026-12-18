import { Module } from '@nestjs/common';
import { NestExpertLoginController } from './nest-expert-login.controller';
import { NestExpertLoginService } from './nest-expert-login.service';

// PrismaModule is @Global(), so PrismaService is automatically available.
@Module({
  controllers: [NestExpertLoginController],
  providers: [NestExpertLoginService],
})
export class NestExpertLoginModule {}

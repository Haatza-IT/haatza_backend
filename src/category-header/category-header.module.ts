import { Module } from '@nestjs/common';
import { CategoryHeaderController } from './category-header.controller';
import { CategoryHeaderService } from './category-header.service';

@Module({
  controllers: [CategoryHeaderController],
  providers: [CategoryHeaderService],
})
export class CategoryHeaderModule {}

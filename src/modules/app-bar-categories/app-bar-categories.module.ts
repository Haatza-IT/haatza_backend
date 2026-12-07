import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { AppBarCategoriesController } from './app-bar-categories.controller';
import { AppBarCategoriesService } from './app-bar-categories.service';

@Module({
  imports: [PrismaModule],
  controllers: [AppBarCategoriesController],
  providers: [AppBarCategoriesService],
  exports: [AppBarCategoriesService],
})
export class AppBarCategoriesModule {}

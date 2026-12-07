import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { AdminAuthGuard } from '../../common/guards/admin-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AppBarCategoriesService } from './app-bar-categories.service';
import {
  appBarCategoriesQuerySchema,
  type AppBarCategoriesQueryDto,
} from './app-bar-categories.schema';
import type { AppBarCategoryListResponse } from './app-bar-categories.types';

@Controller(['api/app-bar-categories', 'app-bar-categories'])
@UseGuards(AdminAuthGuard)
export class AppBarCategoriesController {
  constructor(
    @Inject(AppBarCategoriesService)
    private readonly appBarCategoriesService: AppBarCategoriesService,
  ) {}

  /**
   * Admin dropdown: returns categories for HAATZA or for a specific LITE darkhouse.
   */
  @Get()
  async listCategories(
    @Query(new ZodValidationPipe(appBarCategoriesQuerySchema))
    query: AppBarCategoriesQueryDto,
  ): Promise<AppBarCategoryListResponse> {
    return this.appBarCategoriesService.listCategories(query);
  }
}

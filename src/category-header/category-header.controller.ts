import { Controller, Get, HttpCode, HttpStatus, Inject, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CategoryHeaderService } from './category-header.service';
import { categoryHeaderQuerySchema } from './category-header.schema';

@Controller('api/v1/category-header')
export class CategoryHeaderController {
  constructor(
    @Inject(CategoryHeaderService)
    private readonly service: CategoryHeaderService,
  ) {}

  @Get()
  @HttpCode(HttpStatus.OK)
  async get(
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const parsed = categoryHeaderQuerySchema.safeParse(query);
    if (!parsed.success) {
      res.status(HttpStatus.BAD_REQUEST);
      // status is boolean false, same as the Home Categories PDF error shape
      return {
        status: false,
        message: parsed.error.issues[0].message,
      };
    }
    return this.service.getCategoryHeader(parsed.data);
  }
}

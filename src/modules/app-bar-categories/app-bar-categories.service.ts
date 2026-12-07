import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { AppBarCategoriesQueryDto } from './app-bar-categories.schema';
import type { AppBarCategoryListResponse } from './app-bar-categories.types';

@Injectable()
export class AppBarCategoriesService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Read-only list of categories for the admin dropdown.
   * Does not filter by effective_from/effective_to so admins can see all configured categories.
   */
  async listCategories(query: AppBarCategoriesQueryDto): Promise<AppBarCategoryListResponse> {
    const where: any = {
      module: { equals: query.module, mode: 'insensitive' },
      placement: { equals: query.placement, mode: 'insensitive' },
    };

    if (query.module === 'LITE' && query.darkhouse_id) {
      where.darkhouse_id = { equals: query.darkhouse_id };
    }

    const rows = await this.prisma.app_bar_categories.findMany({
      where,
      orderBy: [{ sequence: 'asc' }, { category_name: 'asc' }],
      select: {
        category_id: true,
        category_name: true,
        category_image: true,
        darkhouse_id: true,
        sequence: true,
        module: true,
      },
    });

    return {
      success: true,
      data: rows.map((row) => ({
        category_id: row.category_id,
        category_name: row.category_name ?? '',
        category_image: row.category_image ?? '',
        darkhouse_id: row.darkhouse_id ?? '',
        sequence: row.sequence ?? 0,
        module: row.module ?? query.module,
      })),
    };
  }
}

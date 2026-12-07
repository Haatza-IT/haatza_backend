import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { DarkhouseListResponse } from './darkhouses.types';

@Injectable()
export class DarkhousesService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Read-only list of active darkhouses for the admin dropdown.
   */
  async listDarkhouses(): Promise<DarkhouseListResponse> {
    const rows = await this.prisma.darkhouse_master.findMany({
      where: { status: true },
      orderBy: { darkhouse_id: 'asc' },
      select: {
        darkhouse_id: true,
        darkhouse_name: true,
      },
    });

    return {
      success: true,
      data: rows.map((row) => ({
        darkhouse_id: row.darkhouse_id,
        name: row.darkhouse_name ?? '',
      })),
    };
  }
}

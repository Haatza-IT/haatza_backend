import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type {
  WidgetMasterDetailResponse,
  WidgetMasterListResponse,
} from './widget-master.types';

@Injectable()
export class WidgetMasterService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Lists active widget types (status = true), sorted by widget_code ASC.
   */
  async listActiveWidgetTypes(): Promise<WidgetMasterListResponse> {
    const rows = await this.prisma.widget_master.findMany({
      where: { status: true },
      orderBy: { widget_code: 'asc' },
      select: {
        widget_id: true,
        widget_code: true,
        widget_name: true,
        description: true,
      },
    });

    return {
      success: true,
      data: rows.map((row) => ({
        widget_id: row.widget_id,
        widget_code: row.widget_code,
        widget_name: row.widget_name,
        description: row.description ?? '',
      })),
    };
  }

  /**
   * Returns one widget_master row by widget_id including required_data.
   */
  async getWidgetMasterById(id: string): Promise<WidgetMasterDetailResponse> {
    const trimmedId = id.trim();
    const row = await this.prisma.widget_master.findUnique({
      where: { widget_id: trimmedId },
    });

    if (!row) {
      throw new NotFoundException(`Widget master with id '${trimmedId}' not found`);
    }

    return {
      success: true,
      data: {
        widget_id: row.widget_id,
        widget_code: row.widget_code,
        widget_name: row.widget_name,
        description: row.description ?? '',
        status: row.status,
        effective_from: row.effective_from ? row.effective_from.toISOString() : null,
        effective_to: row.effective_to ? row.effective_to.toISOString() : null,
        required_data: row.required_data,
        created_by: row.created_by ?? null,
        created_at: row.created_at.toISOString(),
        updated_by: row.updated_by ?? null,
        updated_at: row.updated_at.toISOString(),
      },
    };
  }
}

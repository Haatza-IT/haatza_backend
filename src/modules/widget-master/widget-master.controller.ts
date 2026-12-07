import { Controller, Get, Inject, Param, UseGuards } from '@nestjs/common';
import { AdminAuthGuard } from '../../common/guards/admin-auth.guard';
import { WidgetMasterService } from './widget-master.service';
import type {
  WidgetMasterDetailResponse,
  WidgetMasterListResponse,
} from './widget-master.types';

@Controller(['api/widget-master', 'widget-master'])
@UseGuards(AdminAuthGuard)
export class WidgetMasterController {
  constructor(
    @Inject(WidgetMasterService)
    private readonly widgetMasterService: WidgetMasterService,
  ) {}

  /**
   * Lists all active widget types sorted by widget_code.
   */
  @Get()
  async listActiveWidgetTypes(): Promise<WidgetMasterListResponse> {
    return this.widgetMasterService.listActiveWidgetTypes();
  }

  /**
   * Returns full details (including required_data) for one widget type.
   */
  @Get(':id')
  async getWidgetMasterById(
    @Param('id') id: string,
  ): Promise<WidgetMasterDetailResponse> {
    return this.widgetMasterService.getWidgetMasterById(id);
  }
}

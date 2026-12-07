import { Controller, Get, Inject, Param } from '@nestjs/common';
import { WidgetMasterService } from './widget-master.service';
import type {
  WidgetMasterDetailResponse,
  WidgetMasterListResponse,
} from './widget-master.types';

@Controller(['api/widget-master', 'widget-master'])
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

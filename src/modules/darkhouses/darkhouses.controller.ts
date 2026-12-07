import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { AdminAuthGuard } from '../../common/guards/admin-auth.guard';
import { DarkhousesService } from './darkhouses.service';
import type { DarkhouseListResponse } from './darkhouses.types';

@Controller(['api/darkhouses', 'darkhouses'])
@UseGuards(AdminAuthGuard)
export class DarkhousesController {
  constructor(
    @Inject(DarkhousesService)
    private readonly darkhousesService: DarkhousesService,
  ) {}

  /**
   * Admin dropdown: returns active darkhouses { darkhouse_id, name }.
   */
  @Get()
  async listDarkhouses(): Promise<DarkhouseListResponse> {
    return this.darkhousesService.listDarkhouses();
  }
}

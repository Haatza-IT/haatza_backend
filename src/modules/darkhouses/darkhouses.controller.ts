import { Controller, Get, Inject } from '@nestjs/common';
import { DarkhousesService } from './darkhouses.service';
import type { DarkhouseListResponse } from './darkhouses.types';

@Controller(['api/darkhouses', 'darkhouses'])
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

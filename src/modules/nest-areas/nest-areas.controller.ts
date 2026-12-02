import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  UseGuards,
  Inject,
} from '@nestjs/common';
import { Throttle, seconds } from '@nestjs/throttler';
import { NestAreasService } from './nest-areas.service';
import { AdminAuthGuard } from '../../common/guards/admin-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  createNestAreaSchema,
  queryNestAreasSchema,
  type CreateNestAreaInput,
  type QueryNestAreasInput,
} from './nest-areas.schema';
import type {
  CreateAreaResponse,
  AreaDetailResponse,
  AreaListResponse,
} from './nest-areas.types';

@Controller('nest-areas')
@UseGuards(AdminAuthGuard)
@Throttle({ default: { limit: 60, ttl: seconds(60) } })
export class NestAreasController {
  constructor(
    @Inject(NestAreasService)
    private readonly nestAreasService: NestAreasService,
  ) {}

  /**
   * API 1: POST /nest-areas
   * Admin-only. Creates 1 area and its durations in an atomic transaction.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async createArea(
    @Body(new ZodValidationPipe(createNestAreaSchema)) body: CreateNestAreaInput,
  ): Promise<CreateAreaResponse> {
    return this.nestAreasService.createAreaWithDurations(body);
  }

  /**
   * API 2: GET /nest-areas
   * Admin-only. Returns paginated list of areas.
   */
  @Get()
  @HttpCode(HttpStatus.OK)
  async listAreas(
    @Query(new ZodValidationPipe(queryNestAreasSchema)) query: QueryNestAreasInput,
  ): Promise<AreaListResponse> {
    return this.nestAreasService.listAreas(query);
  }

  /**
   * API 3: GET /nest-areas/:areaName
   * Admin-only. Returns area with all its durations ordered by sequence.
   */
  @Get(':areaName')
  @HttpCode(HttpStatus.OK)
  async getAreaByName(@Param('areaName') areaName: string): Promise<AreaDetailResponse> {
    return this.nestAreasService.getAreaByName(areaName);
  }
}

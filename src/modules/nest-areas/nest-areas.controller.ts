import {
  Controller,
  Get,
  Post,
  Body,
  ParseUUIDPipe,
  Query,
  HttpCode,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import { Throttle, seconds } from '@nestjs/throttler';
import { NestAreasService } from './nest-areas.service';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  createNestAreaSchema,
  queryNestAreasSchema,
  checkAreaSchema,
  type CreateNestAreaInput,
  type QueryNestAreasInput,
  type CheckAreaInput,
} from './nest-areas.schema';

@Controller()
@Throttle({ default: { limit: 60, ttl: seconds(60) } })
export class NestAreasController {
  constructor(
    @Inject(NestAreasService)
    private readonly nestAreasService: NestAreasService,
  ) { }

  @Post('createArea')
  @HttpCode(HttpStatus.CREATED)
  createArea(
    @Body(new ZodValidationPipe(createNestAreaSchema)) body: CreateNestAreaInput,
  ) {
    return this.nestAreasService.createAreaWithDurations(body);
  }

  @Get('getNestAreas')
  listAreas(
    @Query(new ZodValidationPipe(queryNestAreasSchema)) query: QueryNestAreasInput,
  ) {
    return this.nestAreasService.listAreas(query);
  }

  @Get('checkAreaName')
  checkArea(
    @Query(new ZodValidationPipe(checkAreaSchema)) query: CheckAreaInput,
  ) {
    return this.nestAreasService.checkArea(query.areaName);
  }

  @Get('getNestAreaDetails')
  getAreaDetails(@Query('tableId', ParseUUIDPipe) tableId: string) {
    return this.nestAreasService.getAreaById(tableId);
  }
}
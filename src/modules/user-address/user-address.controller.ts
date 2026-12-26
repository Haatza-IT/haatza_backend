import { Body, Controller, Delete, Get, HttpCode, Inject, Post, Put, Query } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { UserAddressService } from './user-address.service';
import {
  createUserAddressSchema,
  CreateUserAddressInput,
  checkUserAddressQuerySchema,
  CheckUserAddressQuery,
  modifyUserAddressSchema,
  ModifyUserAddressInput,
  deleteUserAddressQuerySchema,
  DeleteUserAddressQuery,
} from './user-address.schema';

@Controller()
export class UserAddressController {
  constructor(@Inject(UserAddressService) private readonly service: UserAddressService) { }

  @Post('useraddress')
  @HttpCode(201)
  create(@Body(new ZodValidationPipe(createUserAddressSchema)) body: CreateUserAddressInput) {
    return this.service.create(body);
  }

  @Get('checkuseraddress')
  check(@Query(new ZodValidationPipe(checkUserAddressQuerySchema)) query: CheckUserAddressQuery) {
    return this.service.findByUserId(query.userId);
  }

  @Put('modifyaddress')
  modify(@Body(new ZodValidationPipe(modifyUserAddressSchema)) body: ModifyUserAddressInput) {
    return this.service.modify(body);
  }

  @Delete('deleteaddress')
  remove(@Query(new ZodValidationPipe(deleteUserAddressQuerySchema)) query: DeleteUserAddressQuery) {
    return this.service.remove(query.tableId, query.userId);
  }
}
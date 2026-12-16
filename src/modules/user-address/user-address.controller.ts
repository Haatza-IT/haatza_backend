import { Body, Controller, HttpCode, Inject, Post } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { UserAddressService } from './user-address.service';
import { createUserAddressSchema, CreateUserAddressInput } from './user-address.schema';

@Controller()
export class UserAddressController {
  constructor(@Inject(UserAddressService) private readonly service: UserAddressService) {}

  @Post('useraddress')
  @HttpCode(201)
  create(@Body(new ZodValidationPipe(createUserAddressSchema)) body: CreateUserAddressInput) {
    return this.service.create(body);
  }
}
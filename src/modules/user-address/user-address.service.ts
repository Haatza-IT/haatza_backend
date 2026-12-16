import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CreateUserAddressInput } from './user-address.schema';

@Injectable()
export class UserAddressService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async create(input: CreateUserAddressInput): Promise<{ success: boolean; message: string }> {
    const user = await this.prisma.userMaster.findUnique({
      where: { userId: input.userId },
      select: { userId: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    await this.prisma.user_address.create({
      data: {
        user_id: input.userId,
        full_name: input.fullName,
        phone_number: input.phoneNumber,
        society_id: input.societyId,
        address: input.address,
        city: input.city,
        state: input.state,
        pincode: input.pincode,
        country: input.country,
        territory: input.territory,
        address_type: input.addressType,
        landmark: input.landmark,
        latitude: input.latitude,
        longitude: input.longitude,
        flat_no_floor_no: input.flatNoFloorNo,
        building_tower_name: input.buildingTowerName,
        user_email: input.userEmail,
        darkhouse_id: input.darkhouseId,
        created_by: input.userId,
        updated_by: input.userId,
      },
    });

    return { success: true, message: 'Address added successfully' };
  }
}
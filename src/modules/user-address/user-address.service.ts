import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { CreateUserAddressInput, ModifyUserAddressInput } from './user-address.schema';

export interface UserAddressItem {
  tableId: string;
  userId: string;
  fullName: string | null;
  phoneNumber: string | null;
  societyId: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  country: string | null;
  territory: string | null;
  locality: string | null; // NEW
  addressType: string | null;
  landmark: string | null;
  latitude: number | null;
  longitude: number | null;
  flatNoFloorNo: string | null;
  buildingTowerName: string | null;
  userEmail: string | null;
  darkhouseId: string | null;
  isDefault: boolean;
  notAcceptBooking: boolean;
}

@Injectable()
export class UserAddressService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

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
        locality: input.locality ?? input.territory, // NEW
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

  async findByUserId(
    userId: string,
  ): Promise<{ success: boolean; message: string; data: UserAddressItem[] }> {
    const user = await this.prisma.userMaster.findUnique({
      where: { userId },
      select: { userId: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const rows = await this.prisma.user_address.findMany({
      where: { user_id: userId },
      orderBy: [{ is_default: 'desc' }, { created_at: 'desc' }],
    });

    const data: UserAddressItem[] = rows.map((r) => ({
      tableId: r.table_id,
      userId: r.user_id,
      fullName: r.full_name,
      phoneNumber: r.phone_number,
      societyId: r.society_id,
      address: r.address,
      city: r.city,
      state: r.state,
      pincode: r.pincode,
      country: r.country,
      territory: r.territory,
      locality: r.locality, // NEW
      addressType: r.address_type,
      landmark: r.landmark,
      latitude: r.latitude === null ? null : Number(r.latitude),
      longitude: r.longitude === null ? null : Number(r.longitude),
      flatNoFloorNo: r.flat_no_floor_no,
      buildingTowerName: r.building_tower_name,
      userEmail: r.user_email,
      darkhouseId: r.darkhouse_id,
      isDefault: r.is_default,
      notAcceptBooking: r.not_accept_booking,
    }));

    return {
      success: true,
      message: data.length > 0 ? 'Addresses fetched successfully' : 'No addresses found',
      data,
    };
  }

  async modify(input: ModifyUserAddressInput): Promise<{ success: boolean; message: string }> {
    // Matches on both ids, so a user can only change their own address
    const { count } = await this.prisma.user_address.updateMany({
      where: { table_id: input.tableId, user_id: input.userId },
      data: {
        full_name: input.fullName,
        phone_number: input.phoneNumber,
        society_id: input.societyId,
        address: input.address,
        city: input.city,
        state: input.state,
        pincode: input.pincode,
        country: input.country,
        territory: input.territory,
        locality: input.locality, // omitted = keep the stored value
        address_type: input.addressType,
        landmark: input.landmark,
        latitude: input.latitude,
        longitude: input.longitude,
        flat_no_floor_no: input.flatNoFloorNo,
        building_tower_name: input.buildingTowerName,
        user_email: input.userEmail,
        darkhouse_id: input.darkhouseId,
        updated_by: input.userId,
      },
    });

    if (count === 0) {
      throw new NotFoundException('Address not found');
    }

    return { success: true, message: 'Address updated successfully' };
  }

  async remove(tableId: string, userId: string): Promise<{ success: boolean; message: string }> {
    const { count } = await this.prisma.user_address.deleteMany({
      where: { table_id: tableId, user_id: userId },
    });

    if (count === 0) {
      throw new NotFoundException('Address not found');
    }

    return { success: true, message: 'Address deleted successfully' };
  }
}
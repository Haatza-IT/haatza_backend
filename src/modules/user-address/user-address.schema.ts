import { z } from 'zod';

const optionalText = (max: number) => z.string().trim().max(max).optional();
const tableId = z.string().trim().uuid();

export const createUserAddressSchema = z.object({
  userId: z.string().trim().min(1).max(50),
  fullName: z.string().trim().min(1).max(100),
  phoneNumber: z.string().trim().min(1).max(15),
  societyId: optionalText(50),
  address: z.string().trim().min(1).max(100),
  city: z.string().trim().min(1).max(50),
  state: z.string().trim().min(1).max(50),
  pincode: z.string().trim().min(1).max(15),
  country: z.string().trim().min(1).max(50),
  territory: optionalText(100),
  locality: optionalText(100), // NEW
  addressType: optionalText(50),
  landmark: optionalText(100),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  flatNoFloorNo: optionalText(100),
  buildingTowerName: optionalText(150),
  userEmail: z.string().trim().email().max(255).optional(),
  darkhouseId: optionalText(100),
});

export type CreateUserAddressInput = z.infer<typeof createUserAddressSchema>;

export const checkUserAddressQuerySchema = z.object({
  userId: z.string().trim().min(1).max(50),
});

export type CheckUserAddressQuery = z.infer<typeof checkUserAddressQuerySchema>;

export const modifyUserAddressSchema = createUserAddressSchema.extend({ tableId });

export type ModifyUserAddressInput = z.infer<typeof modifyUserAddressSchema>;

export const deleteUserAddressQuerySchema = z.object({
  tableId,
  userId: z.string().trim().min(1).max(50),
});

export type DeleteUserAddressQuery = z.infer<typeof deleteUserAddressQuerySchema>;
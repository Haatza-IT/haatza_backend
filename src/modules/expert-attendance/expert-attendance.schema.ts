import { z } from 'zod';

const latitude = z.coerce.number().min(-90).max(90);
const longitude = z.coerce.number().min(-180).max(180);

// attendance_date and expert_name are not read from the app: the server sets them
export const checkInSchema = z.object({
    expert_id: z.string().trim().min(1).max(10),
    area_name: z.string().trim().min(1).max(100),
    check_in_location: z.string().trim().min(1),
    check_in_latitude: latitude,
    check_in_longitude: longitude,
    check_in_photo: z.string().trim().url().max(500),
});

export const checkOutSchema = z.object({
    attendance_id: z.string().trim().min(1).max(30),
    area_name: z.string().trim().min(1).max(100),
    check_out_location: z.string().trim().min(1),
    check_out_latitude: latitude,
    check_out_longitude: longitude,
    check_out_photo: z.string().trim().url().max(500),
});

export type CheckInDto = z.infer<typeof checkInSchema>;
export type CheckOutDto = z.infer<typeof checkOutSchema>;
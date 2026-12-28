import { z } from 'zod';

const money = z.number().min(0).optional().nullable();

const extendOptionSchema = z.object({
  duration: z.string(),
  display_duration: z.string(),
  mrp: z.number().min(0),
  onsale: z.number().min(0),
});

// Same values as AnanthNagar
const DEFAULT_EXTEND_DETAILS = [
  { duration: '30 mins', display_duration: '30mins', mrp: 75, onsale: 15 },
  { duration: '15 mins', display_duration: '15mins', mrp: 50, onsale: 10 },
];

export const createDurationItemSchema = z
  .object({
    duration: z.coerce.number().int().positive('duration must be minutes, e.g. 60'),
    displayTime: z.string().trim().max(50).optional().nullable(),
    sequence: z.number().int().optional().nullable(),
    price: z.number().min(0),
    originalPrice: money, // accepted but not stored; price is returned instead
    isActive: z.boolean().optional(),
    status: z.boolean().optional(),
    badge: z.string().trim().max(50).optional().nullable(),
    firstTimeUser: money,
    secondTimeUser: money,
    secoundtimeuser: money, // Wix spelling, used by the UI
    regularUser: money,
    govtTax: z.number().int().min(0).max(100).default(5),
    expertMobilityFee: z.number().min(0).default(5),
    platformFee: z.number().min(0).default(0),
    acceptInstance: z.boolean().default(true),
    acceptSchedule: z.boolean().default(true),
    extendDetails: z.array(extendOptionSchema).default(DEFAULT_EXTEND_DETAILS),
    // accepted but not stored
    _id: z.any().optional(),
    tableId: z.any().optional(),
    areaName: z.any().optional(),
    startTime: z.any().optional(),
    endTime: z.any().optional(),
  })
  .strict();

const areaName = z
  .string()
  .trim()
  .min(1, 'areaName is required')
  .max(100)
  .regex(/^[A-Za-z0-9_]+$/, 'Only letters, numbers and underscore are allowed')
  .refine((v) => v.toLowerCase() !== 'check', 'This area name is reserved');

export const createNestAreaSchema = z
  .object({
    areaName,
    city: z.string().trim().optional().nullable(),
    state: z.string().trim().optional().nullable(),
    country: z.string().trim().optional().nullable(),
    pincode: z.union([z.string(), z.number()]).optional().nullable(),
    latitude: z.number().min(-90).max(90).optional().nullable(),
    longitude: z.number().min(-180).max(180).optional().nullable(),
    coverageRadius: z.number().min(0).max(9999).optional().nullable(),
    surgePricing: money,
    priorityArea: z.boolean().default(false),
    isActive: z.boolean().optional(),
    status: z.boolean().optional(),
    acceptBooking: z.boolean().optional(),
    serviceStatus: z.boolean().optional(),
    workingHours: z.string().trim().max(50).optional().nullable(),
    searchKey: z.string().trim().max(150).optional().nullable(),
    durations: z.array(createDurationItemSchema).min(1).max(20),
    // accepted but not stored
    _id: z.any().optional(),
    tableId: z.any().optional(),
    expertCount: z.any().optional(),
    workersAvailable: z.any().optional(),
    estimatedTimeInMinutes: z.any().optional(),
    nearestWorkerDistanceMeters: z.any().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const values = data.durations.map((d) => d.duration);
    if (new Set(values).size !== values.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['durations'],
        message: 'Each duration must be unique',
      });
    }
  });

export type CreateNestAreaInput = z.infer<typeof createNestAreaSchema>;

const optionalBoolean = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === 'true'));

export const queryNestAreasSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().optional(),
  status: optionalBoolean,
  isActive: optionalBoolean,
});

export type QueryNestAreasInput = z.infer<typeof queryNestAreasSchema>;

export const checkAreaSchema = z.object({
  areaName: z.string().trim().min(1, 'areaName is required'),
});

export type CheckAreaInput = z.infer<typeof checkAreaSchema>;
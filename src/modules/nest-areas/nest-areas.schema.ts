import { z } from 'zod';

export const IGNORED_FIELDS = [
  '_id',
  'originalPrice',
  'startTime',
  'endTime',
  'workersAvailable',
  'estimatedTimeInMinutes',
  'nearestWorkerDistanceMeters',
] as const;

export const createDurationItemSchema = z
  .object({
    duration: z
      .union([z.number(), z.string()])
      .transform((val, ctx) => {
        const parsed = typeof val === 'number' ? val : parseInt(String(val).trim(), 10);
        if (Number.isNaN(parsed) || !Number.isInteger(parsed) || parsed <= 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'duration must be a positive integer in minutes',
          });
          return z.NEVER;
        }
        return parsed;
      }),
    displayTime: z.string().trim().optional().nullable(),
    sequence: z.number().int('sequence must be an integer').optional().nullable(),
    price: z
      .number()
      .min(0, 'price cannot be negative'),
    isActive: z.boolean().optional(),
    status: z.boolean().optional(),
    badge: z.string().trim().optional().nullable(),
    firstTimeUser: z.number().min(0, 'firstTimeUser price cannot be negative').optional().nullable(),
    secondTimeUser: z.number().min(0, 'secondTimeUser price cannot be negative').optional().nullable(),
    secoundtimeuser: z.number().min(0, 'secoundtimeuser price cannot be negative').optional().nullable(),
    regularUser: z.number().min(0, 'regularUser price cannot be negative').optional().nullable(),

    // Explicitly ignored fields (accepted so request does not fail, but stripped before persistence)
    _id: z.any().optional(),
    originalPrice: z.any().optional(),
    startTime: z.any().optional(),
    endTime: z.any().optional(),
    workersAvailable: z.any().optional(),
    estimatedTimeInMinutes: z.any().optional(),
    nearestWorkerDistanceMeters: z.any().optional(),
  })
  .strict()
  .transform((data) => {
    // Record which ignored fields arrived in this duration item
    const presentIgnored: string[] = [];
    for (const f of IGNORED_FIELDS) {
      if ((data as any)[f] !== undefined) {
        presentIgnored.push(f);
      }
    }

    const effectiveStatus = data.isActive !== undefined ? data.isActive : data.status !== undefined ? data.status : true;
    const effectiveSecondTime = data.secondTimeUser !== undefined ? data.secondTimeUser : data.secoundtimeuser;
    const cleanBadge = data.badge && data.badge.trim().length > 0 ? data.badge.trim() : null;

    return {
      duration: data.duration,
      displayTime: data.displayTime ?? null,
      sequence: data.sequence ?? null,
      price: data.price,
      status: effectiveStatus,
      badge: cleanBadge,
      firstTimeUserPrice: data.firstTimeUser ?? null,
      secondTimeUserPrice: effectiveSecondTime ?? null,
      regularUserPrice: data.regularUser ?? null,
      _arrivedIgnoredFields: presentIgnored,
      _usedMisspelledSecoundTime: data.secoundtimeuser !== undefined && data.secondTimeUser === undefined,
    };
  });

export const createNestAreaSchema = z
  .object({
    areaName: z
      .string()
      .trim()
      .min(1, 'areaName is required and cannot be empty'),
    city: z.string().trim().optional().nullable(),
    state: z.string().trim().optional().nullable(),
    country: z.string().trim().optional().nullable(),
    pincode: z
      .union([z.string(), z.number()])
      .optional()
      .nullable()
      .transform((val) => (val !== undefined && val !== null ? String(val).trim() : null)),
    coverageRadius: z.number().min(0, 'coverageRadius cannot be negative').optional().nullable(),
    surgePricing: z.number().min(0, 'surgePricing cannot be negative').optional().nullable(),
    priorityArea: z.boolean().optional().default(false),
    isActive: z.boolean().optional(),
    status: z.boolean().optional(),
    workingHours: z.string().trim().optional().nullable(),
    acceptBooking: z.boolean().optional().default(false),
    latitude: z
      .number()
      .min(-90, 'latitude must be between -90 and 90')
      .max(90, 'latitude must be between -90 and 90')
      .optional()
      .nullable(),
    longitude: z
      .number()
      .min(-180, 'longitude must be between -180 and 180')
      .max(180, 'longitude must be between -180 and 180')
      .optional()
      .nullable(),
    expertCount: z.number().int('expertCount must be an integer').min(0).optional().default(0),
    searchKey: z.string().trim().optional().nullable(),

    durations: z
      .array(createDurationItemSchema)
      .min(1, 'At least 1 duration is required')
      .max(20, 'Maximum 20 durations are allowed per area'),

    // Explicitly ignored fields at area level
    _id: z.any().optional(),
    originalPrice: z.any().optional(),
    startTime: z.any().optional(),
    endTime: z.any().optional(),
    workersAvailable: z.any().optional(),
    estimatedTimeInMinutes: z.any().optional(),
    nearestWorkerDistanceMeters: z.any().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    // Validate uniqueness of duration values
    const seen = new Set<number>();
    for (let i = 0; i < data.durations.length; i++) {
      const dur = data.durations[i].duration;
      if (seen.has(dur)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['durations', i, 'duration'],
          message: `Duplicate duration value '${dur}' minutes in request. Each duration in the request must be unique.`,
        });
      }
      seen.add(dur);
    }
  })
  .transform((data) => {
    // Record any ignored fields at top level
    const topLevelIgnored: string[] = [];
    for (const f of IGNORED_FIELDS) {
      if ((data as any)[f] !== undefined) {
        topLevelIgnored.push(f);
      }
    }

    const effectiveStatus = data.isActive !== undefined ? data.isActive : data.status !== undefined ? data.status : true;

    return {
      areaName: data.areaName,
      city: data.city ?? null,
      state: data.state ?? null,
      country: data.country ?? null,
      pinCode: data.pincode ?? null,
      coverageRadius: data.coverageRadius ?? null,
      surgeField: data.surgePricing ?? 1.0,
      priorityArea: data.priorityArea ?? false,
      status: effectiveStatus,
      workingHours: data.workingHours ?? null,
      acceptBooking: data.acceptBooking ?? false,
      latitude: data.latitude ?? null,
      longitude: data.longitude ?? null,
      expertCount: data.expertCount ?? 0,
      searchKey: data.searchKey ?? null,
      durations: data.durations,
      _arrivedIgnoredFields: [
        ...topLevelIgnored,
        ...data.durations.flatMap((d) => d._arrivedIgnoredFields),
      ],
      _usedMisspelledSecoundTime: data.durations.some((d) => d._usedMisspelledSecoundTime),
    };
  });

export type CreateNestAreaInput = z.infer<typeof createNestAreaSchema>;

export const queryNestAreasSchema = z
  .object({
    page: z
      .union([z.string(), z.number()])
      .optional()
      .default(1)
      .transform((val, ctx) => {
        const parsed = typeof val === 'number' ? val : parseInt(String(val).trim(), 10);
        if (Number.isNaN(parsed) || parsed < 1) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'page must be an integer greater than or equal to 1',
          });
          return z.NEVER;
        }
        return parsed;
      }),
    limit: z
      .union([z.string(), z.number()])
      .optional()
      .default(20)
      .transform((val, ctx) => {
        const parsed = typeof val === 'number' ? val : parseInt(String(val).trim(), 10);
        if (Number.isNaN(parsed) || parsed < 1 || parsed > 100) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'limit must be an integer between 1 and 100',
          });
          return z.NEVER;
        }
        return parsed;
      }),
    search: z.string().trim().optional(),
    status: z
      .union([z.string(), z.boolean()])
      .optional()
      .transform((val) => {
        if (val === undefined || val === null || val === '') return undefined;
        if (typeof val === 'boolean') return val;
        const s = String(val).trim().toLowerCase();
        if (s === 'true' || s === '1') return true;
        if (s === 'false' || s === '0') return false;
        return undefined;
      }),
    isActive: z
      .union([z.string(), z.boolean()])
      .optional()
      .transform((val) => {
        if (val === undefined || val === null || val === '') return undefined;
        if (typeof val === 'boolean') return val;
        const s = String(val).trim().toLowerCase();
        if (s === 'true' || s === '1') return true;
        if (s === 'false' || s === '0') return false;
        return undefined;
      }),
  });

export type QueryNestAreasInput = z.infer<typeof queryNestAreasSchema>;

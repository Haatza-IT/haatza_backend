import { z } from 'zod';

export const assignExpertSchema = z.object({
  bookingId: z.uuid(),
  expertId: z.string().trim().min(1).max(30),
  reason: z.string().trim().max(255).optional(),
});

export type AssignExpertDto = z.infer<typeof assignExpertSchema>;
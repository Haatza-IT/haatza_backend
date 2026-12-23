import { BadRequestException } from '@nestjs/common';
import type { NestBookingDetails } from '../nestbooking-details/nestbooking-details.types';

export const BOOKING_STATUS = {
  PENDING_PAYMENT: 'pending payment',
  BOOKED: 'booked',
  ASSIGNED: 'assigned',
  ONGOING: 'ongoing',
  RESCHEDULE: 'reschedule',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  // Legacy / gateway labels used only in read filters or Razorpay gateway error capture
  PENDING: 'pending',
  CONFIRMED: 'confirmed',
  FAILED: 'failed',
} as const;

export type BookingStatus = (typeof BOOKING_STATUS)[keyof typeof BOOKING_STATUS];

export const BOOKING_STATUS_BOOLEAN_MAP = {
  ongoing: true,
  reschedule: true,
  assigned: true,
  booked: true,
  'on the way': true,
  arrived: true,
  cancelled: false,
  'pending payment': false,
  completed: false,
} as const satisfies Record<string, boolean>;

export type LifecycleBookingStatus = keyof typeof BOOKING_STATUS_BOOLEAN_MAP;

/**
 * Maps a booking lifecycle status_label to its exact Boolean status value.
 * Throws BadRequestException (400) for any unsupported label rather than guessing.
 */
export function resolveBookingStatusState(label: string): {
  status: boolean;
  statusLabel: LifecycleBookingStatus;
} {
  const normalized = (label ?? '').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(BOOKING_STATUS_BOOLEAN_MAP, normalized)) {
    const statusLabel = normalized as LifecycleBookingStatus;
    return {
      status: BOOKING_STATUS_BOOLEAN_MAP[statusLabel],
      statusLabel,
    };
  }
  throw new BadRequestException({
    success: false,
    message: `Unsupported booking status_label: "${label}". Allowed values: ${Object.keys(BOOKING_STATUS_BOOLEAN_MAP).join(', ')}`,
    errors: [{ field: 'status_label', message: 'Unsupported status_label' }],
  });
}

export interface NestDateOption {
  date: string; // YYYY-MM-DD (IST)
  label: string; // Today | Tomorrow | Mon, 21 Dec
  dayName: string;
}

export interface NestDurationOption {
  duration: number; // minutes
  displayTime: string;
  badge: string;
  sequence: number;
  /** nest_duration.price as stored (always the original price) */
  originalPrice: number;
  /** 0 when the user's active pass covers this duration, otherwise tier price (fallback to originalPrice) */
  price: number;
  govtTax: number;
  expertMobilityFee: number;
  platformFee: number;
  acceptSchedule: boolean;
  acceptInstant: boolean;
  isPassApplied: boolean;
  /** nestpass_booking.pass_id of the pass covering this duration, "" when none */
  passId: string;
  /** nestpass_booking.booking_id of that pass purchase, "" when none */
  passBookingId: string;
  /** nestpass_booking.remaining_visits of that pass, 0 when none or null */
  remainingVisits: number;
}

/**
 * One pass on sale in the society's locality (nest_pass).
 * Never contains null: text -> "", numbers -> 0.
 */
export interface NestPassOption {
  /** nest_pass.table_id (UUID), "" when missing */
  table_id: string;
  price: number;
  mrp: number;
  price_per_visit: number;
  expert_mobility_fee: number;
  platform_fee: number;
  government_tax: number;
  maximum_selling_count: number;
}

export interface NestSlotOption {
  startTime: string; // HH:mm (24h)
  endTime: string; // HH:mm (24h)
  label: string; // 12:15 PM
  /** true when at least one expert can take the whole duration, else false */
  available: boolean;
}

export interface NestAvailabilityData {
  serviceAvailable: boolean;
  societyId: string;
  societyName: string;
  workingHours: { start: string; end: string } | null;
  hasActivePass: boolean;
  /** Passes on sale in this society's locality, excluding ones the user already has active */
  passes: NestPassOption[];
  userType: 'first' | 'second' | 'regular';
  dates: NestDateOption[];
  durations: NestDurationOption[];
  selectedDate: string | null;
  selectedDuration: number | null;
  slots: NestSlotOption[];
  message?: string;
  /** NEW (optional): today's date in IST (YYYY-MM-DD) as the server sees it */
  serverDateIst?: string;
  /** NEW (optional): the date the client sent, or null when none was sent */
  requestedDate?: string | null;
  /** NEW (optional): true when the server replaced the requested date with the next available date */
  dateAdjusted?: boolean;
}

export interface InitiateBookingData extends NestBookingDetails {
  table_id: string;
  payment_required: boolean;
  razorpay_order_id?: string;
  razorpay_key_id?: string;
  amount: number;
  currency: 'INR';
}

export interface VerifyPaymentBaseData {
  booking_id: string;
  table_id: string;
  society_id: number;
  status: string;
  status_label: string;
  payment_status: boolean;
  payment_id: string;
  razorpay_order_id: string;
  expert_id: string;
  expert_name: string;
  expert_photo: string;
}

export interface VerifyPaymentData extends NestBookingDetails {
  table_id: string;
  status: string;
  razorpay_order_id: string;
}
export const BOOKING_STATUS = {
  PENDING: 'pending',
  BOOKED: 'booked',
  ASSIGNED: 'assigned',
  CONFIRMED: 'confirmed',
  ONGOING: 'ongoing',
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
} as const;

export type BookingStatus = (typeof BOOKING_STATUS)[keyof typeof BOOKING_STATUS];

export interface NestDateOption {
  date: string; // YYYY-MM-DD (IST)
  label: string; // Today | Tomorrow | Mon, Tue...
  dayName: string;
}

export interface NestDurationOption {
  duration: number; // minutes
  displayTime: string;
  badge: string;
  sequence: number;
  /** nest_duration.price as stored (always the original price) */
  originalPrice: number;
  /** 0 when the user's active pass covers this duration, otherwise originalPrice */
  price: number;
  isPassApplied: boolean;
  /** nestpass_booking.pass_id of the pass covering this duration, "" when none */
  passId: string;
  /** nestpass_booking.booking_id of that pass purchase, "" when none */
  passBookingId: string;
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
  dates: NestDateOption[];
  durations: NestDurationOption[];
  selectedDate: string | null;
  selectedDuration: number | null;
  slots: NestSlotOption[];
  message?: string;
}

export interface InitiateBookingData {
  booking_id: string;
  table_id: string;
  society_id: number;
  pass_id: string;
  nest_pass_booking_id: string;
  expert_id: string;
  expert_name: string;
  expert_photo: string;
  payment_required: boolean;
  razorpay_order_id?: string;
  razorpay_key_id?: string;
  amount: number;
  currency: 'INR';
}

export interface VerifyPaymentData {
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

export interface PassBookingDetails {
  table_id: string;
  booking_id: string;
  user_id: string;
  pass_id: string;
  status: boolean;
  total_visits: number;
  remaining_visits: number;
  completed_visits: number;
  duration: string;
  validity_days: number;
  expired_on: string;
  mrp: number;
  selling_price: number;
  base_price: number;
  paid_amount: number;
  captured_amount: number;
  expert_mobility_fee: number;
  platform_fee: number;
  govt_tax: number;
  wallet_usage: number;
  wallet_held: number;
  wallet_deduction_failed: boolean;
  payment_method: string;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  paid_on: string;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export interface InitiatePassBookingData extends PassBookingDetails {
  payment_required: boolean;
  razorpay_key_id: string;
  amount: number;
  currency: 'INR';
}

export interface VerifyPassBookingData extends PassBookingDetails {
  payment_required: boolean;
  razorpay_key_id: string;
  amount: number;
  currency: 'INR';
}

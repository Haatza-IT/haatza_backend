export interface InitiateExtendBookingData {
  booking_id: string;
  expert_id: string;
  is_extended: 'extended_initiated';
  extended_amount: number;
  extended_duration: number;
  extended_cgst: number;
  extended_sgst: number;
  extended_igst: number;
  razorpay_order_id: string;
  razorpay_key_id: string;
  amount: number; // total payable in paise (including GST)
  currency: string;
  payment_status: string;
}

export interface InitiateExtendBookingResponse {
  success: true;
  message: string;
  data: InitiateExtendBookingData;
}

export interface VerifyExtendBookingPaymentData {
  booking_id: string;
  expert_id: string;
  is_extended: 'extended_paid';
  extended_amount: number;
  extended_duration: number;
  extended_payment_id: string;
  extended_razorpay_order_id: string;
  extended_cgst: number;
  extended_sgst: number;
  extended_igst: number;
  payment_status: 'captured';
}

export interface VerifyExtendBookingPaymentResponse {
  success: true;
  message: string;
  data: VerifyExtendBookingPaymentData;
}

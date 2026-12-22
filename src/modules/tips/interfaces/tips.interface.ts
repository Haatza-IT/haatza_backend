export interface TipsInitiateData {
  booking_id: string;
  tips: number;
  tips_status: 'initiated';
  tips_razorpay_order_id: string;
  razorpay_key_id: string;
  amount: number;
  currency: string;
}

export interface TipsInitiateResponse {
  success: true;
  message: string;
  data: TipsInitiateData;
}

export interface TipsVerifyData {
  booking_id: string;
  tips: number;
  tips_status: 'paid';
  tips_razorpay_order_id: string;
  razorpay_payment_id: string;
  expert_id: string;
  expert_earnings_created: boolean;
}

export interface TipsVerifyResponse {
  success: true;
  message: string;
  data: TipsVerifyData;
}

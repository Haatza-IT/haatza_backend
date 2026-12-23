export interface WalletCreditInitiateData {
  transaction_id: string;
  wallet_id: string;
  type: 'credit';
  amount: number;
  currency: string;
  balance_before: number;
  balance_after: number;
  status: 'initiated';
  payment_mode: 'razorpay';
  razorpay_order_id: string;
  razorpay_key_id: string;
}

export interface WalletDebitSuccessData {
  transaction_id: string;
  wallet_id: string;
  type: 'debit';
  amount: number;
  currency: string;
  balance_before: number;
  balance_after: number;
  status: 'paid';
  payment_mode: 'wallet';
  payment_id: null;
  razorpay_order_id: null;
}

export interface WalletInsufficientBalanceData {
  wallet_id: string;
  available_balance: number;
  requested_amount: number;
}

export type WalletInitiateResponse =
  | {
      success: true;
      message: 'Wallet credit payment initiated successfully';
      data: WalletCreditInitiateData;
    }
  | {
      success: true;
      message: 'Wallet debit successful';
      data: WalletDebitSuccessData;
    }
  | {
      success: false;
      message: 'Insufficient wallet balance';
      data: WalletInsufficientBalanceData;
    };

export interface WalletCreditVerifyData {
  transaction_id: string;
  wallet_id: string;
  type: 'credit';
  amount: number;
  currency: string;
  balance_before: number;
  balance_after: number;
  status: 'paid';
  payment_mode: 'razorpay';
  razorpay_order_id: string;
  payment_id: string;
}

export interface WalletAlreadyProcessedData {
  transaction_id: string;
  wallet_id: string;
  type: 'credit';
  status: 'paid';
  balance_after: number;
}

export type WalletVerifyResponse =
  | {
      success: true;
      message: 'Wallet credit payment verified successfully';
      data: WalletCreditVerifyData;
    }
  | {
      success: true;
      message: 'This wallet transaction has already been completed';
      data: WalletAlreadyProcessedData;
    };

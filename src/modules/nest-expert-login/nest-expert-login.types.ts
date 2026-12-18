export interface ExpertLoginData {
  user_id: string;
  name: string;
  email: string;
  phone_number: string;
  expert_fcm_token: string;
  expert_id: string;
  is_nest_expert: boolean;
}

export interface ExpertLoginResponse {
  success: true;
  message: string;
  data: ExpertLoginData;
}

export interface CheckExpertStatusData {
  user_id: string;
  email: string;
  phone_number: string;
  is_nest_expert: boolean;
}

export type CheckExpertStatusResponse =
  | {
      success: true;
      message: string;
      data: CheckExpertStatusData;
    }
  | {
      success: false;
      message: string;
    };

export const NEST_EXPERT_LOGIN_MESSAGES = {
  LOGIN_SUCCESS: 'Expert login successful',
  INVALID_CREDENTIALS: 'Invalid email or password',
  EXPERT_VERIFIED: 'NEST expert verified',
  EXPERT_NOT_AVAILABLE: 'NEST expert access is not available',
} as const;

export interface SellerLoginDetails {
  userId: string;
  name: string;
  email: string;
  phoneNumber: string;
  referralCode: string;
  referredByCode: string;
  isSeller: boolean;
  isSellerOnboarded: boolean;
  status: boolean;
  sellerId: string;
  sellerAddress1: string;
  sellerAddress2: string;
  city: string;
  state: string;
  country: string;
  pinCode: string;
  sellerPickupAddress: string;
  pickupLocationId: string;
  sellerOnboardedAt: string;
  latitude: number;
  longitude: number;
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  accountManager: string;
  gstin: string;
  companyName: string;
  panNumber: string;
  isGSTRegistered: boolean;
  createdAt: string;
  updatedAt: string;
  created_by: string;
  updated_by: string;
  seller_fcm_token: string;
}

export interface SellerLoginEmailResponse {
  status: 'success';
  message: {
    success: true;
    message: 'Login successful';
    seller: SellerLoginDetails;
  };
}

export interface SerializedArea {
  areaName: string;
  city: string | null;
  state: string | null;
  country: string | null;
  pincode: string | null;
  isActive: boolean;
  latitude: number | null;
  longitude: number | null;
  coverageRadius: number | null;
  expertCount: number;
  searchKey: string | null;
  surgePricing: number;
  workingHours: string | null;
  acceptBooking: boolean;
  priorityArea: boolean;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SerializedDuration {
  duration: number;
  areaName: string;
  displayTime: string | null;
  sequence: number | null;
  price: number;
  isActive: boolean;
  badge: string | null;
  firstTimeUser: number | null;
  secondTimeUser: number | null;
  regularUser: number | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAreaResponse {
  success: boolean;
  message: string;
  area: SerializedArea;
  durationCount: number;
  durations: SerializedDuration[];
}

export interface AreaDetailResponse {
  success: boolean;
  area: SerializedArea;
  durations: SerializedDuration[];
}

export interface AreaListResponse {
  success: boolean;
  data: SerializedArea[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

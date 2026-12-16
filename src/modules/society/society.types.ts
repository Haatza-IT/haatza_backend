import { LatLng, PreparedPolygon } from '../../common/utils/geo.util';

export interface CachedSociety {
  societyId: string; // BigInt converted to string (BigInt is not JSON serializable)
  locality: string;
  polygon: PreparedPolygon;
}

export interface CheckLocationResponse {
  status: boolean;
  message: string;
  locality: string;
  societyId: string;
  polygon: LatLng[];
}
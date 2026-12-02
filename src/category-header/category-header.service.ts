import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { CategoryHeaderQuery } from './category-header.schema';

// Move to .env / config later. Do not hard-code in real production.
const AVG_SPEED_KMPH = 20;
const PREP_BUFFER_MIN = 5;
// Used when the request does not send a placement
const DEFAULT_PLACEMENT = 'mobile app';

const MSG = {
  HAATZA: 'Available',
  OPEN: 'Store open',
  CLOSED: 'Store closed',
  NO_STORE: 'No store available',
} as const;

interface CategoryRow {
  category_id: string;
  category_name: string;
  category_image: string | null;
  app_bar_image: string | null;
  app_bar_primary_colour: string | null;
  app_bar_secondary_colour: string | null;
  text_colour: string | null;
  is_background_image: boolean;
  darkhouse_id: string | null;
  sequence: number | null;
}

interface DarkhouseRow {
  darkhouse_id: string;
  darkhouse_name: string;
  latitude: number | null;
  longitude: number | null;
  service_radius_km: number | null;
  accept_orders: boolean;
  is_open_now: boolean;
  surge_active: boolean | null;
  surge_free_delivery_limit: number | null;
  distance_km: number;
}

interface AddressRow {
  address_type: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  country: string | null;
  landmark: string | null;
  latitude: number | null;
  longitude: number | null;
}

interface CategoryItem {
  categoryId: string;
  categoryName: string;
  image: string;
  appbarColor: string;
  appbarSecondaryColor: string;
  appbarImage: string;
  categoryTextColor: string;
  appbarbackground: boolean;
  warehouseId: string;
  sequence: number;
}

interface AddressDto {
  label: string;
  address: string;
  lat: number;
  long: number;
  darkhouseId: string;
}

type NearestAddress = AddressDto | Record<string, never>;

interface CategoryHeaderResponse {
  status: boolean;
  message: string;
  nearestAddress: NearestAddress;
  primaryDarkhouseId: string;
  secondaryDarkhouseId: string;
  distance: number; // meters
  surgeFee: boolean;
  surgeFreeDeliveryLimit: number | '';
  deliveryTime: string; // e.g. "5 minutes", "" when not applicable
  categoryData: CategoryItem[];
}

@Injectable()
export class CategoryHeaderService {
  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
  ) {}

  async getCategoryHeader(q: CategoryHeaderQuery): Promise<CategoryHeaderResponse> {
    const placement = q.placement && q.placement !== '' ? q.placement : DEFAULT_PLACEMENT;
    return q.module === 'haatza' ? this.getHaatza(q, placement) : this.getLite(q, placement);
  }

  // ---------------- HAATZA ----------------
  private async getHaatza(
    q: CategoryHeaderQuery,
    placement: string,
  ): Promise<CategoryHeaderResponse> {
    // territory is required for haatza (validated in schema).
    // Rows store territory = 'all'. Accept 'all' plus the given state code.
    const territory = q.territory as string;

    const [rows, address] = await Promise.all([
      this.prisma.$queryRaw<CategoryRow[]>(Prisma.sql`
        SELECT category_id::text AS category_id, category_name, category_image,
               app_bar_image, app_bar_primary_colour, app_bar_secondary_colour,
               text_colour, is_background_image, darkhouse_id, sequence
        FROM app_bar_categories
        WHERE UPPER(module) = 'HAATZA'
          AND (LOWER(territory) = LOWER(${territory}) OR LOWER(territory) = 'all')
          AND LOWER(TRIM(placement)) = LOWER(${placement})
          AND (effective_from IS NULL OR effective_from <= NOW())
          AND (effective_to   IS NULL OR effective_to   >= NOW())
        ORDER BY sequence ASC
      `),
      q.userEmail ? this.findRecentAddress(q.userEmail) : Promise.resolve(null),
    ]);

    // Haatza has no primary darkhouse. Distance = user address -> nearest active darkhouse (meters).
    let distance = 0;
    if (address && address.latitude != null && address.longitude != null) {
      const nearest = await this.findNearestDarkhouse(address.latitude, address.longitude);
      if (nearest && nearest.latitude != null && nearest.longitude != null) {
        distance = this.haversineMeters(
          address.latitude,
          address.longitude,
          nearest.latitude,
          nearest.longitude,
        );
      }
    }

    return this.build({
      status: true,
      message: MSG.HAATZA,
      nearestAddress: this.mapAddress(address, ''),
      distance,
      surgeFee: false, // Haatza never has surge
      surgeFreeDeliveryLimit: '',
      deliveryTime: '',
      categoryData: rows.map((r) => this.mapCategory(r)),
    });
  }

  // ---------------- LITE ----------------
  private async getLite(
    q: CategoryHeaderQuery,
    placement: string,
  ): Promise<CategoryHeaderResponse> {
    const lat = q.latitude as number;
    const lng = q.longitude as number;
    const email = q.userEmail as string;

    // Step 1: nearest active darkhouse (from request location) = primary
    const primary = await this.findNearestDarkhouse(lat, lng);

    // Step 2: none or too far -> No store available
    if (!primary || primary.distance_km > Number(primary.service_radius_km ?? 0)) {
      return this.build({
        status: false,
        message: MSG.NO_STORE,
        distance: primary ? Math.round(primary.distance_km * 1000) : 0,
      });
    }

    // Step 3: closed -> skip categories and secondary darkhouse
    if (!primary.accept_orders || !primary.is_open_now) {
      const address = await this.findNearestAddress(email, lat, lng);
      const distance = this.distanceToPrimary(primary, address);
      return this.build({
        status: false,
        message: MSG.CLOSED,
        nearestAddress: this.mapAddress(address, primary.darkhouse_id),
        primaryDarkhouseId: primary.darkhouse_id,
        distance,
        deliveryTime: this.formatMinutes(this.calculateEtaMinutes(distance)),
      });
    }

    // Step 4: independent queries run in PARALLEL
    const [categories, secondary, address] = await Promise.all([
      this.findLiteCategories(primary.darkhouse_id, placement),
      this.findNearestDarkhouse(lat, lng, primary.darkhouse_id),
      this.findNearestAddress(email, lat, lng),
    ]);

    const distance = this.distanceToPrimary(primary, address);

    // surgeFee comes from darkhouse_master.surge_active (set manually by admin)
    const surgeFee = primary.surge_active === true;

    return this.build({
      status: true,
      message: MSG.OPEN,
      nearestAddress: this.mapAddress(address, primary.darkhouse_id),
      primaryDarkhouseId: primary.darkhouse_id,
      secondaryDarkhouseId: secondary?.darkhouse_id ?? '',
      distance,
      surgeFee,
      surgeFreeDeliveryLimit: surgeFee ? Number(primary.surge_free_delivery_limit ?? 0) : '',
      deliveryTime: this.formatMinutes(this.calculateEtaMinutes(distance)),
      categoryData: categories.map((r) => this.mapCategory(r)),
    });
  }

  // ---------------- queries ----------------
  private async findNearestDarkhouse(
    lat: number,
    lng: number,
    excludeId?: string,
  ): Promise<DarkhouseRow | null> {
    const exclude = excludeId ? Prisma.sql`AND darkhouse_id <> ${excludeId}` : Prisma.empty;

    const rows = await this.prisma.$queryRaw<DarkhouseRow[]>(Prisma.sql`
      SELECT darkhouse_id, darkhouse_name,
             latitude::float8 AS latitude,
             longitude::float8 AS longitude,
             service_radius_km::float8 AS service_radius_km,
             accept_orders,
             surge_active,
             surge_free_delivery_limit::float8 AS surge_free_delivery_limit,
             (CASE
                WHEN start_time IS NULL OR end_time IS NULL THEN TRUE
                WHEN start_time <= end_time THEN
                  (NOW() AT TIME ZONE 'Asia/Kolkata')::time BETWEEN start_time AND end_time
                ELSE
                  (NOW() AT TIME ZONE 'Asia/Kolkata')::time >= start_time
                  OR (NOW() AT TIME ZONE 'Asia/Kolkata')::time <= end_time
              END) AS is_open_now,
             ROUND((6371 * ACOS(LEAST(1, GREATEST(-1,
               COS(RADIANS(${lat}::float8)) * COS(RADIANS(latitude::float8)) *
               COS(RADIANS(longitude::float8) - RADIANS(${lng}::float8)) +
               SIN(RADIANS(${lat}::float8)) * SIN(RADIANS(latitude::float8))
             ))))::numeric, 2)::float8 AS distance_km
      FROM darkhouse_master
      WHERE status = TRUE
        AND latitude IS NOT NULL AND longitude IS NOT NULL
        ${exclude}
      ORDER BY distance_km ASC, darkhouse_id ASC
      LIMIT 1
    `);
    return rows[0] ?? null;
  }

  private findLiteCategories(darkhouseId: string, placement: string) {
    return this.prisma.$queryRaw<CategoryRow[]>(Prisma.sql`
      SELECT category_id::text AS category_id, category_name, category_image,
             app_bar_image, app_bar_primary_colour, app_bar_secondary_colour,
             text_colour, is_background_image, darkhouse_id, sequence
      FROM app_bar_categories
      WHERE UPPER(module) = 'LITE'
        AND darkhouse_id = ${darkhouseId}
        AND LOWER(TRIM(placement)) = LOWER(${placement})
        AND (effective_from IS NULL OR effective_from <= NOW())
        AND (effective_to   IS NULL OR effective_to   >= NOW())
      ORDER BY sequence ASC
    `);
  }

  // Lite: user's saved address nearest to the request location
  private async findNearestAddress(email: string, lat: number, lng: number) {
    const rows = await this.prisma.$queryRaw<AddressRow[]>(Prisma.sql`
      SELECT address_type, address_line1, address_line2, city, state, pincode,
             country, landmark,
             latitude::float8 AS latitude, longitude::float8 AS longitude
      FROM user_address
      WHERE user_email = ${email}
        AND latitude IS NOT NULL AND longitude IS NOT NULL
      ORDER BY ROUND((6371 * ACOS(LEAST(1, GREATEST(-1,
               COS(RADIANS(${lat}::float8)) * COS(RADIANS(latitude::float8)) *
               COS(RADIANS(longitude::float8) - RADIANS(${lng}::float8)) +
               SIN(RADIANS(${lat}::float8)) * SIN(RADIANS(latitude::float8))
             ))))::numeric, 2) ASC, user_id ASC
      LIMIT 1
    `);
    return rows[0] ?? null;
  }

  // Haatza: most recently updated address of the user
  private async findRecentAddress(email: string) {
    const rows = await this.prisma.$queryRaw<AddressRow[]>(Prisma.sql`
      SELECT address_type, address_line1, address_line2, city, state, pincode,
             country, landmark,
             latitude::float8 AS latitude, longitude::float8 AS longitude
      FROM user_address
      WHERE user_email = ${email}
      ORDER BY updated_at DESC, user_id DESC
      LIMIT 1
    `);
    return rows[0] ?? null;
  }

  // ---------------- helpers ----------------
  // Great-circle distance in whole meters
  private haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371000;
    const rad = (d: number) => (d * Math.PI) / 180;
    const dLat = rad(lat2 - lat1);
    const dLon = rad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(a))));
  }

  // Meters from the user's nearest address to the primary darkhouse.
  // Fallback (no address): request location -> darkhouse distance.
  private distanceToPrimary(primary: DarkhouseRow, address: AddressRow | null): number {
    if (
      address &&
      address.latitude != null &&
      address.longitude != null &&
      primary.latitude != null &&
      primary.longitude != null
    ) {
      return this.haversineMeters(
        address.latitude,
        address.longitude,
        primary.latitude,
        primary.longitude,
      );
    }
    return Math.round(primary.distance_km * 1000);
  }

  // distance in meters -> minutes
  private calculateEtaMinutes(distanceMeters: number): number {
    return Math.round((distanceMeters / 1000 / AVG_SPEED_KMPH) * 60 + PREP_BUFFER_MIN);
  }

  private formatMinutes(minutes: number): string {
    return `${minutes} minutes`;
  }

  // Every field always present. No null: "" for text, 0 for numbers, [] for lists, {} for address.
  private build(p: Partial<CategoryHeaderResponse>): CategoryHeaderResponse {
    return {
      status: p.status ?? false,
      message: p.message ?? '',
      nearestAddress: p.nearestAddress ?? {},
      primaryDarkhouseId: p.primaryDarkhouseId ?? '',
      secondaryDarkhouseId: p.secondaryDarkhouseId ?? '',
      distance: p.distance ?? 0,
      surgeFee: p.surgeFee ?? false,
      surgeFreeDeliveryLimit: p.surgeFreeDeliveryLimit ?? '',
      deliveryTime: p.deliveryTime ?? '',
      categoryData: p.categoryData ?? [],
    };
  }

  // No address, or no usable address text -> {} (empty object, never null).
  // Otherwise { label, address, lat, long, darkhouseId } (no id).
  private mapAddress(r: AddressRow | null, darkhouseId: string): NearestAddress {
    if (!r) return {};
    const address = [
      r.address_line1,
      r.address_line2,
      r.city,
      r.state,
      r.pincode,
      r.country,
      r.landmark,
    ]
      .map((s) => (s ?? '').trim())
      .filter((s) => s !== '')
      .join(', ');
    if (address === '') return {};
    return {
      label: r.address_type ?? '',
      address,
      lat: r.latitude ?? 0,
      long: r.longitude ?? 0,
      darkhouseId,
    };
  }

  private mapCategory(r: CategoryRow): CategoryItem {
    return {
      categoryId: r.category_id,
      categoryName: r.category_name ?? '',
      image: r.category_image ?? '',
      appbarColor: r.app_bar_primary_colour ?? '',
      appbarSecondaryColor: r.app_bar_secondary_colour ?? '',
      appbarImage: r.app_bar_image ?? '',
      categoryTextColor: r.text_colour ?? '',
      appbarbackground: r.is_background_image ?? false,
      warehouseId: r.darkhouse_id ?? '',
      sequence: Number(r.sequence ?? 0),
    };
  }
}

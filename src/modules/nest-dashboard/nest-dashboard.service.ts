import { Inject, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { TtlCache } from '../../common/utils/ttl-cache';
import {
  inBBox,
  pointInPolygon,
  preparePolygon,
  PreparedPolygon,
} from '../../common/utils/geo.util';

const BUFFER_MINUTES = 15; // time for the expert to reach the home (instant booking cut-off)
const ETA_EXTRA_MINUTES = 5; // extra minutes added to the estimated time
const AVG_SPEED_KMPH = Number(process.env.NEST_AVG_SPEED_KMPH) || 20;
const MAX_ADDRESS_KM = 5; // only saved addresses within 5 km of the current location count
const DEFAULT_SERVICE_RADIUS_M = 5000; // used when area_master.coverage_radius is empty

const SHORT_TTL_MS = (Number(process.env.NEST_CACHE_TTL_SECONDS) || 60) * 1000;
const LONG_TTL_MS = 5 * 60 * 1000;

const MSG_COMING_SOON = 'Not available, we are coming soon';
const MSG_SERVICE_UNAVAILABLE = 'Service unavailable';
const MSG_AVAILABLE = 'available';

interface AddressRow {
  user_id: string;
  full_name: string | null;
  phone_number: string | null;
  society_id: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  pincode: string | null;
  address_type: string | null;
  flat_no_floor_no: string | null;
  building_tower_name: string | null;
  user_email: string | null;
  locality: string | null;
  latitude: number | null;
  longitude: number | null;
}

interface DurationRow {
  duration: number;
  display_time: string | null;
  sequence: number | null;
  badge: string | null;
  base_price: number | null;
  first_price: number | null;
  second_price: number | null;
  regular_price: number | null;
  govt_tax: number | null;
  expert_mobility_fee: number | null;
  platform_fee: number | null;
  accept_instance: boolean | null;
  accept_schedule: boolean | null;
}

interface AreaRow {
  accept_booking: boolean;
  nest_instant_booking: boolean | null;
  working_hours: string | null;
  latitude: number | null;
  longitude: number | null;
  coverage_radius: number | null; // meters
}

interface PassSaleRow {
  passId: string;
  dashboardBanner: string | null;
  popupBanner: string | null;
  areaName: string | null;
  passType: string | null;
  totalVisits: number | null;
  price: number;
  validityDays: number | null;
  sequence: number | null;
  expiryDate: Date | null;
}

interface CouponRow {
  id: string;
  code: string;
  title: string;
  description: string | null;
  discount_type: string;
  discount_value: number;
  maximum_discount_amount: number | null;
  minimum_order_value: number;
  applies_to: string | null;
  payment_mode: string | null;
  valid_from: Date | null;
  valid_to: Date | null;
  total_usage_limit: number | null;
  per_user_limit: number | null;
  used_count: number;
  type: string | null;
}

interface ActivePassRow {
  pass_id: string;
  remaining_visits: number | null;
  total_visits: number | null;
  expired_on: Date | null;
}

interface SocietyShape {
  societyId: string;
  polygon: PreparedPolygon;
}

interface LocalityData {
  durations: DurationRow[];
  passes: PassSaleRow[];
  area: AreaRow | undefined;
}

// ----- shapes returned to the app -----

// Object with only the fields that actually have a value
type Compact = Record<string, string | number>;

interface DurationOut {
  duration: number;
  displayTime: string;
  sequence: number;
  badge: string;
  price: number;
  originalPrice: number;
  govtTax: number;
  expertMobilityFee: number;
  platformFee: number;
  acceptSchedule: boolean;
  acceptInstant: boolean;
}

interface PassOut {
  passId: string;
  dashboardBanner: string;
  popupBanner: string;
  areaName: string;
  passType: string;
  totalVisits: number;
  price: number;
  validityDays: number;
  sequence: number;
  expiryDate: string;
}

interface CouponOut {
  id: string;
  code: string;
  title: string;
  description: string;
  discountType: string;
  discountValue: number;
  maximumDiscountAmount: number;
  minimumOrderValue: number;
  appliesTo: string;
  paymentMode: string;
  validFrom: string;
  validTo: string;
  type: string;
}

type ServicesResult = ReturnType<NestDashboardService['mapServices']>;

function minutesNowIst(): number {
  const base = process.env.NEST_TEST_NOW ? new Date(process.env.NEST_TEST_NOW) : new Date();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(base);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

// Reads both "9:00 AM" and "19:00"
function parseClock(text: string): number | null {
  const match = /(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(text);
  if (!match) return null;
  let h = Number(match[1]);
  const half = match[3]?.toUpperCase();
  if (half) {
    h = h % 12;
    if (half === 'PM') h += 12;
  }
  return h * 60 + Number(match[2]);
}

function parseWorkingHours(text: string | null): { open: number; close: number } | null {
  if (!text) return null;
  const [a, b] = text.split('-');
  if (!a || !b) return null;
  const open = parseClock(a);
  const close = parseClock(b);
  return open === null || close === null ? null : { open, close };
}

// Straight line distance in km between two points
function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Centre point of a polygon (average of its corner points)
function polygonCenter(polygon: PreparedPolygon): { lat: number; lng: number } {
  const total = polygon.points.length;
  const lat = polygon.points.reduce((sum, p) => sum + p.lat, 0) / total;
  const lng = polygon.points.reduce((sum, p) => sum + p.lng, 0) / total;
  return { lat, lng };
}

// Turns a value into a list. Accepts a jsonb array (already parsed by Prisma),
// a JSON list in text, or text split by new line or |. Never returns null.
function toList(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  const text = String(value).trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v).trim()).filter(Boolean);
    } catch {
      // not JSON, fall through
    }
  }
  return text
    .split(/\r?\n|\|/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Null-free defaults: text -> "", number -> 0, date -> "" (ISO string when present)
const str = (v: string | null | undefined): string => v ?? '';
const num = (v: number | null | undefined): number => (v === null || v === undefined ? 0 : Number(v));
const iso = (d: Date | null | undefined): string => (d ? d.toISOString() : '');

@Injectable()
export class NestDashboardService implements OnModuleInit {
  private readonly logger = new Logger(NestDashboardService.name);

  // Caches: the same for every user, so they are shared
  private readonly servicesCache = new TtlCache<ServicesResult>(LONG_TTL_MS, 1);
  private readonly societiesCache = new TtlCache<SocietyShape[]>(LONG_TTL_MS, 1);
  private readonly localityCache = new TtlCache<LocalityData>(SHORT_TTL_MS, 300);
  private readonly couponsCache = new TtlCache<CouponRow[]>(SHORT_TTL_MS, 10);

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  // Fill the big caches when the server starts, so the first request is not slow
  async onModuleInit(): Promise<void> {
    try {
      await Promise.all([this.getServices(), this.getSocieties()]);
    } catch (error) {
      this.logger.warn(`Cache warm-up skipped: ${(error as Error).message}`);
    }
  }

  async get(userId?: string, latitude?: number, longitude?: number) {
    // Not logged in (or no location): services only
    if (!userId || latitude === undefined || longitude === undefined) {
      return this.comingSoon(await this.getServices());
    }

    // Round 1: everything here runs at the same time
    const [user, addressRows, countRows, passRows, usageRows, services, societies] =
      await Promise.all([
        this.prisma.userMaster.findUnique({ where: { userId }, select: { userId: true } }),
        // Nearest saved address, only if it is within 5 km of the current location
        this.prisma.$queryRaw<AddressRow[]>`
          SELECT * FROM (
            SELECT user_id, full_name, phone_number, society_id, address, city, state, country,
                   pincode, address_type, "flat_no/floor_no" AS flat_no_floor_no,
                   "building/tower_name" AS building_tower_name, user_email, locality,
                   latitude::float8 AS latitude, longitude::float8 AS longitude,
                   6371 * acos(least(1, greatest(-1,
                     cos(radians(${latitude}::float8)) * cos(radians(latitude::float8))
                     * cos(radians(longitude::float8) - radians(${longitude}::float8))
                     + sin(radians(${latitude}::float8)) * sin(radians(latitude::float8))))) AS distance_km
            FROM user_address
            WHERE user_id = ${userId} AND latitude IS NOT NULL AND longitude IS NOT NULL
          ) t
          WHERE t.distance_km <= ${MAX_ADDRESS_KM}::float8
          ORDER BY t.distance_km ASC
          LIMIT 1`,
        this.prisma.$queryRaw<{ total: number }[]>`
          SELECT count(*)::int AS total FROM nest_bookings
          WHERE user_id = ${userId} AND status = true`,
        this.prisma.$queryRaw<ActivePassRow[]>`
          SELECT pass_id, remaining_visits, total_visits, expired_on
          FROM nestpass_booking
          WHERE user_id = ${userId} AND status = true
            AND (expired_on IS NULL OR expired_on > now())
            AND COALESCE(remaining_visits, 0) > 0
          ORDER BY expired_on ASC NULLS LAST
          LIMIT 1`,
        // How many times this user used each coupon
        this.prisma.$queryRaw<{ coupon_id: string; used: number }[]>`
          SELECT coupon_id, count(*)::int AS used FROM coupon_usages
          WHERE user_id = ${userId} AND status = 'used'
          GROUP BY coupon_id`,
        this.getServices(),
        this.getSocieties(),
      ]);

    if (!user) throw new NotFoundException('User not found');

    const address = addressRows[0] ?? null;

    // No saved address within 5 km of the given location: services only
    if (!address || !address.locality) {
      return this.serviceUnavailable(services);
    }

    const bookingCount = countRows[0]?.total ?? 0;
    const userType = bookingCount === 0 ? 'first' : bookingCount <= 10 ? 'second' : 'regular';
    const couponType =
      userType === 'first' ? 'nest_first_user' : userType === 'second' ? 'nest_second_user' : 'nest_regular_user';
    const activePass = passRows[0] ?? null;

    const locality = address.locality;

    // Round 2: from the cache (no database call when the cache is warm)
    const [localityData, couponRowsAll] = await Promise.all([
      this.getLocalityData(locality),
      this.getCoupons(couponType),
    ]);

    const { durations: durationRows, area } = localityData;
    const society = this.findSociety(societies, address);
    const insideServiceArea = this.isInsideServiceArea(society, area, latitude, longitude);
    const available = insideServiceArea && !!area && durationRows.length > 0;

    // Outside the service area, or no area/prices set up: services only
    if (!available) {
      return this.serviceUnavailable(services);
    }

    const durations: DurationOut[] = durationRows.map((d) => {
      const normal =
        userType === 'first' ? d.first_price : userType === 'second' ? d.second_price : d.regular_price;
      return {
        duration: num(d.duration),
        displayTime: str(d.display_time),
        sequence: num(d.sequence),
        badge: str(d.badge),
        price: activePass ? 0 : num(normal),
        originalPrice: num(d.base_price),
        govtTax: num(d.govt_tax),
        expertMobilityFee: num(d.expert_mobility_fee),
        platformFee: num(d.platform_fee),
        acceptSchedule: d.accept_schedule === true,
        acceptInstant: d.accept_instance === true && this.canBookInstantly(area, d.duration),
      };
    });

    const nowMs = Date.now();
    const passes: PassOut[] = localityData.passes
      .filter((p) => !p.expiryDate || p.expiryDate.getTime() > nowMs)
      .map((p) => ({
        passId: str(p.passId),
        dashboardBanner: str(p.dashboardBanner),
        popupBanner: str(p.popupBanner),
        areaName: str(p.areaName),
        passType: str(p.passType),
        totalVisits: num(p.totalVisits),
        price: num(p.price),
        validityDays: num(p.validityDays),
        sequence: num(p.sequence),
        expiryDate: iso(p.expiryDate),
      }));

    return {
      success: true,
      message: MSG_AVAILABLE,
      nearestAddress: this.mapAddress(address),
      userType,
      estimatedTimeInMinutes: this.estimateMinutes(society, address) ?? 0,
      durations,
      services,
      coupons: this.pickCoupons(couponRowsAll, usageRows),
      passes,
      activePass: this.mapActivePass(activePass),
      // true if at least one duration can be booked right now
      acceptInstantBooking: durations.some((d) => d.acceptInstant),
    };
  }

  // ---------- cached loaders ----------

  private getServices(): Promise<ServicesResult> {
    return this.servicesCache.get('services', async () => {
      const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT service_id, name, price::float8 AS price, image,
               service_included, service_excluded, sequence
        FROM nest_service_master
        WHERE lower(status) = 'true'
        ORDER BY sequence NULLS LAST, name`;
      return this.mapServices(rows);
    });
  }

  private getSocieties(): Promise<SocietyShape[]> {
    return this.societiesCache.get('societies', async () => {
      const rows = await this.prisma.societyMaster.findMany({
        where: { isActive: true },
        select: { societyId: true, polygon: true },
      });
      const shapes: SocietyShape[] = [];
      for (const row of rows) {
        const polygon = preparePolygon(row.polygon as unknown[]);
        if (polygon) shapes.push({ societyId: row.societyId.toString(), polygon });
      }
      return shapes;
    });
  }

  private getLocalityData(locality: string): Promise<LocalityData> {
    return this.localityCache.get(locality.toLowerCase(), async () => {
      const [durations, passes, areas] = await Promise.all([
        this.prisma.$queryRaw<DurationRow[]>`
          SELECT duration, display_time, sequence, badge,
                 price::float8 AS base_price,
                 first_time_user_price::float8 AS first_price,
                 second_time_user_price::float8 AS second_price,
                 regular_user_price::float8 AS regular_price,
                 govt_tax::float8 AS govt_tax,
                 expert_mobility_fee::float8 AS expert_mobility_fee,
                 platform_fee::float8 AS platform_fee,
                 accept_instance, accept_schedule
          FROM nest_duration
          WHERE lower(area_name) = lower(${locality}) AND status = true
          ORDER BY sequence NULLS LAST, duration`,
        this.prisma.$queryRaw<PassSaleRow[]>`
          SELECT pass_id AS "passId", dashboard_banner AS "dashboardBanner",
                 pop_up_banner AS "popupBanner", area_name AS "areaName",
                 pass_type AS "passType", total_visits AS "totalVisits",
                 price::float8 AS price, validity_days AS "validityDays",
                 sequence, expiry_date AS "expiryDate"
          FROM nest_pass
          WHERE lower(area_name) = lower(${locality}) AND lower(status) = 'true'
          ORDER BY sequence NULLS LAST`,
        this.prisma.$queryRaw<AreaRow[]>`
          SELECT accept_booking, nest_instant_booking, working_hours,
                 latitude::float8 AS latitude, longitude::float8 AS longitude,
                 coverage_radius::float8 AS coverage_radius
          FROM area_master
          WHERE lower(area_name) = lower(${locality})`,
      ]);
      return { durations, passes, area: areas[0] };
    });
  }

  private getCoupons(couponType: string): Promise<CouponRow[]> {
    return this.couponsCache.get(couponType, () =>
      this.prisma.$queryRaw<CouponRow[]>`
        SELECT c.id, c.code, c.title, c.description, c.discount_type,
               c.discount_value::float8 AS discount_value,
               c.maximum_discount_amount::float8 AS maximum_discount_amount,
               c.minimum_order_value::float8 AS minimum_order_value,
               c.applies_to, c.payment_mode, c.valid_from, c.valid_to,
               c.total_usage_limit, c.per_user_limit, c.used_count, c.type
        FROM coupons c
        WHERE c.type = ${couponType} AND c.status = true AND c.deleted_at IS NULL
        ORDER BY c.created_at ASC`,
    );
  }

  // ---------- helpers ----------

  // Date and limit checks run on every request, on the cached rows
  private pickCoupons(rows: CouponRow[], usage: { coupon_id: string; used: number }[]): CouponOut[] {
    const usedByUser = new Map(usage.map((u) => [u.coupon_id, u.used]));
    const now = Date.now();
    return rows
      .filter(
        (c) =>
          (!c.valid_from || c.valid_from.getTime() <= now) &&
          (!c.valid_to || c.valid_to.getTime() >= now) &&
          (c.total_usage_limit === null || c.used_count < c.total_usage_limit) &&
          (c.per_user_limit === null || (usedByUser.get(c.id) ?? 0) < c.per_user_limit),
      )
      .map((c) => ({
        id: str(c.id),
        code: str(c.code),
        title: str(c.title),
        description: str(c.description),
        discountType: str(c.discount_type),
        discountValue: num(c.discount_value),
        maximumDiscountAmount: num(c.maximum_discount_amount),
        minimumOrderValue: num(c.minimum_order_value),
        appliesTo: str(c.applies_to),
        paymentMode: str(c.payment_mode),
        validFrom: iso(c.valid_from),
        validTo: iso(c.valid_to),
        type: str(c.type),
      }));
  }

  // The current location must be inside the society polygon, or within the radius of its centre.
  // Radius = area_master.coverage_radius (meters), or 5 km when it is empty.
  // If no society is found, the area_master point is the centre.
  private isInsideServiceArea(
    society: SocietyShape | null,
    area: AreaRow | undefined,
    lat: number,
    lng: number,
  ): boolean {
    const radiusMeters =
      area?.coverage_radius && area.coverage_radius > 0 ? area.coverage_radius : DEFAULT_SERVICE_RADIUS_M;
    const radiusKm = radiusMeters / 1000;

    if (society) {
      if (inBBox(lat, lng, society.polygon) && pointInPolygon(lat, lng, society.polygon.points)) {
        return true;
      }
      const c = polygonCenter(society.polygon);
      return distanceKm(c.lat, c.lng, lat, lng) <= radiusKm;
    }

    if (area && area.latitude !== null && area.longitude !== null) {
      return distanceKm(area.latitude, area.longitude, lat, lng) <= radiusKm;
    }
    return false;
  }

  // Finds the society of the address: by society id first, then by the polygon that holds the point
  private findSociety(shapes: SocietyShape[], address: AddressRow): SocietyShape | null {
    const wantedId = address.society_id?.trim();
    if (wantedId) {
      const byId = shapes.find((s) => s.societyId === wantedId);
      if (byId) return byId;
    }

    if (address.latitude === null || address.longitude === null) return null;
    const lat = address.latitude;
    const lng = address.longitude;
    return (
      shapes.find((s) => inBBox(lat, lng, s.polygon) && pointInPolygon(lat, lng, s.polygon.points)) ??
      null
    );
  }

  // Distance from the society polygon centre to the nearest address, then minutes, then +5
  private estimateMinutes(society: SocietyShape | null, address: AddressRow): number | null {
    if (!society || address.latitude === null || address.longitude === null) return null;
    const center = polygonCenter(society.polygon);
    const km = distanceKm(center.lat, center.lng, address.latitude, address.longitude);
    const travelMinutes = Math.ceil((km / AVG_SPEED_KMPH) * 60);
    return travelMinutes + ETA_EXTRA_MINUTES;
  }

  mapServices(rows: Record<string, unknown>[]) {
    const data = rows.map((r) => ({
      serviceId: String(r.service_id ?? ''),
      name: String(r.name ?? ''),
      price: Number(r.price ?? 0),
      image: String(r.image ?? ''),
      sequence: Number(r.sequence ?? 0),
      serviceIncluded: toList(r.service_included),
      serviceExcluded: toList(r.service_excluded),
    }));
    return {
      message: 'Services Fetched Successfully',
      totalServices: data.length,
      data,
    };
  }

  // Only fields with a real value are returned. No address (or nothing filled) gives {}
  private mapAddress(a: AddressRow | null): Compact {
    const out: Compact = {};
    if (!a) return out;

    const add = (key: string, value: string | number | null | undefined) => {
      if (value === null || value === undefined) return;
      if (typeof value === 'string' && value.trim() === '') return;
      out[key] = value;
    };

    add('userId', a.user_id);
    add('fullName', a.full_name);
    add('phoneNumber', a.phone_number);
    add('societyId', a.society_id);
    add('address', a.address);
    add('city', a.city);
    add('state', a.state);
    add('country', a.country);
    add('pincode', a.pincode);
    add('addressType', a.address_type);
    add('flatNoFloorNo', a.flat_no_floor_no);
    add('buildingTowerName', a.building_tower_name);
    add('userEmail', a.user_email);
    add('locality', a.locality);
    add('latitude', a.latitude);
    add('longitude', a.longitude);
    return out;
  }

  // No active pass gives {}. With a pass, only the fields that have a value are returned
  private mapActivePass(p: ActivePassRow | null): Compact {
    const out: Compact = {};
    if (!p) return out;

    out.passId = p.pass_id;
    if (p.remaining_visits !== null && p.remaining_visits !== undefined) out.visitsLeft = p.remaining_visits;
    if (p.total_visits !== null && p.total_visits !== undefined) out.totalVisits = p.total_visits;
    if (p.expired_on) out.expiresOn = p.expired_on.toISOString();
    return out;
  }

  // Same shape as the normal response, so the app can parse every case the same way
  private emptyResponse(message: string, services: ServicesResult) {
    return {
      success: true,
      message,
      nearestAddress: this.mapAddress(null),
      userType: '',
      estimatedTimeInMinutes: 0,
      durations: [] as DurationOut[],
      services,
      coupons: [] as CouponOut[],
      passes: [] as PassOut[],
      activePass: this.mapActivePass(null),
      acceptInstantBooking: false,
    };
  }

  // No userId (not logged in) or no location: services only
  private comingSoon(services: ServicesResult) {
    return this.emptyResponse(MSG_COMING_SOON, services);
  }

  // Location is too far from any saved address, or outside the service area: services only
  private serviceUnavailable(services: ServicesResult) {
    return this.emptyResponse(MSG_SERVICE_UNAVAILABLE, services);
  }

  // Both switches on, shop is open, and this duration can finish before closing
  private canBookInstantly(area: AreaRow | undefined, duration: number): boolean {
    if (!area || !area.accept_booking || !area.nest_instant_booking) return false;
    const hours = parseWorkingHours(area.working_hours);
    if (!hours) return false;

    const now = minutesNowIst();
    return now >= hours.open && now <= hours.close - duration - BUFFER_MINUTES;
  }
}
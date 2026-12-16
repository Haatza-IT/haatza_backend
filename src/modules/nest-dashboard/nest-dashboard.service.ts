import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';

const BUFFER_MINUTES = 15;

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
}

interface DurationRow {
  duration: number;
  display_time: string | null;
  sequence: number | null;
  badge: string | null;
  first_price: number | null;
  second_price: number | null;
  regular_price: number | null;
  accept_instance: boolean | null;
}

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

function parseClock(text: string): number | null {
  const match = /(\d{1,2}):(\d{2})\s*(AM|PM)/i.exec(text);
  if (!match) return null;
  let h = Number(match[1]) % 12;
  if (match[3].toUpperCase() === 'PM') h += 12;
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

@Injectable()
export class NestDashboardService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async get(userId: string, latitude: number, longitude: number) {
    const user = await this.prisma.userMaster.findUnique({
      where: { userId },
      select: { userId: true },
    });
    if (!user) throw new NotFoundException('User not found');

    // Round 1: these do not depend on each other
    const [addressRows, countRows, passRows] = await Promise.all([
      this.prisma.$queryRaw<AddressRow[]>`
        SELECT user_id, full_name, phone_number, society_id, address, city, state, country,
               pincode, address_type, "flat_no/floor_no" AS flat_no_floor_no,
               "building/tower_name" AS building_tower_name, user_email, locality
        FROM user_address
        WHERE user_id = ${userId} AND latitude IS NOT NULL AND longitude IS NOT NULL
        ORDER BY 6371 * acos(least(1, greatest(-1,
          cos(radians(${latitude}::float8)) * cos(radians(latitude::float8))
          * cos(radians(longitude::float8) - radians(${longitude}::float8))
          + sin(radians(${latitude}::float8)) * sin(radians(latitude::float8))))) ASC
        LIMIT 1`,
      this.prisma.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total FROM nest_bookings
        WHERE user_id = ${userId} AND status = true`,
      this.prisma.$queryRaw<
        { pass_id: string; remaining_visits: number | null; total_visits: number | null; expired_on: Date | null }[]
      >`
        SELECT pass_id, remaining_visits, total_visits, expired_on
        FROM nestpass_booking
        WHERE user_id = ${userId} AND status = true
          AND (expired_on IS NULL OR expired_on > now())
          AND COALESCE(remaining_visits, 0) > 0
        ORDER BY expired_on ASC NULLS LAST
        LIMIT 1`,
    ]);

    const address = addressRows[0] ?? null;
    const bookingCount = countRows[0]?.total ?? 0;
    const userType = bookingCount === 0 ? 'first' : bookingCount <= 10 ? 'second' : 'regular';
    const couponType =
      userType === 'first' ? 'nest_first_user' : userType === 'second' ? 'nest_second_user' : 'nest_regular_user';
    const activePass = passRows[0] ?? null;

    if (!address || !address.locality) {
      return {
        success: true,
        message: 'No saved address found',
        address: null,
        userType,
        durations: [],
        coupons: [],
        passes: [],
        activePass: this.mapActivePass(activePass),
        acceptInstantBooking: false,
      };
    }

    const locality = address.locality;

    // Round 2: need the locality from round 1
    const [durationRows, couponRows, saleRows, areaRows] = await Promise.all([
      this.prisma.$queryRaw<DurationRow[]>`
        SELECT duration, display_time, sequence, badge,
               first_time_user_price::float8 AS first_price,
               second_time_user_price::float8 AS second_price,
               regular_user_price::float8 AS regular_price,
               accept_instance
        FROM nest_duration
        WHERE lower(area_name) = lower(${locality}) AND status = true
        ORDER BY sequence`,
      this.prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT c.id, c.code, c.title, c.description, c.discount_type,
               c.discount_value::float8 AS discount_value,
               c.maximum_discount_amount::float8 AS maximum_discount_amount,
               c.minimum_order_value::float8 AS minimum_order_value
        FROM coupons c
        WHERE c.type = ${couponType} AND c.status = true AND c.deleted_at IS NULL
          AND (c.valid_from IS NULL OR c.valid_from <= now())
          AND (c.valid_to IS NULL OR c.valid_to >= now())
          AND (c.total_usage_limit IS NULL OR c.used_count < c.total_usage_limit)
          AND (c.per_user_limit IS NULL OR
               (SELECT count(*) FROM coupon_usages cu
                WHERE cu.coupon_id = c.id AND cu.user_id = ${userId} AND cu.status = 'used') < c.per_user_limit)`,
      this.prisma.$queryRaw<Record<string, unknown>[]>`
        SELECT pass_id, dashboard_banner, pop_up_banner, pass_type, total_visits,
               price::float8 AS price, validity_days
        FROM nest_pass
        WHERE lower(area_name) = lower(${locality}) AND lower(status) = 'true'
          AND (expiry_date IS NULL OR expiry_date > now())
        ORDER BY sequence`,
      this.prisma.$queryRaw<
        { accept_booking: boolean; nest_instant_booking: boolean | null; working_hours: string | null }[]
      >`
        SELECT accept_booking, nest_instant_booking, working_hours
        FROM area_master
        WHERE lower(area_name) = lower(${locality})`,
    ]);

    const durations = durationRows.map((d) => {
      const normal =
        userType === 'first' ? d.first_price : userType === 'second' ? d.second_price : d.regular_price;
      return {
        duration: d.duration,
        displayTime: d.display_time,
        badge: d.badge,
        price: activePass ? 0 : normal,
        originalPrice: normal,
      };
    });

    return {
      success: true,
      message: 'Nest dashboard fetched successfully',
      address: {
        userId: address.user_id,
        fullName: address.full_name,
        phoneNumber: address.phone_number,
        societyId: address.society_id,
        address: address.address,
        city: address.city,
        state: address.state,
        country: address.country,
        pincode: address.pincode,
        addressType: address.address_type,
        flatNoFloorNo: address.flat_no_floor_no,
        buildingTowerName: address.building_tower_name,
        userEmail: address.user_email,
        locality: address.locality,
      },
      userType,
      durations,
      coupons: couponRows,
      passes: saleRows,
      activePass: this.mapActivePass(activePass),
      acceptInstantBooking: this.canBookInstantly(areaRows[0], durationRows),
    };
  }

  private mapActivePass(
    p: { pass_id: string; remaining_visits: number | null; total_visits: number | null; expired_on: Date | null } | null,
  ) {
    if (!p) return null;
    return {
      passId: p.pass_id,
      visitsLeft: p.remaining_visits ?? 0,
      totalVisits: p.total_visits,
      expiresOn: p.expired_on,
    };
  }

  private canBookInstantly(
    area: { accept_booking: boolean; nest_instant_booking: boolean | null; working_hours: string | null } | undefined,
    durations: DurationRow[],
  ): boolean {
    if (!area || !area.nest_instant_booking) return false;
    const hours = parseWorkingHours(area.working_hours);
    if (!hours) return false;

    const enabled = durations.filter((d) => d.accept_instance === true).map((d) => d.duration);
    if (enabled.length === 0) return false;

    const shortest = Math.min(...enabled);
    const lastAccept = hours.close - shortest - BUFFER_MINUTES;
    const now = minutesNowIst();
    return now >= hours.open && now <= lastAccept;
  }
}
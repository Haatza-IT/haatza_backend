import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';

export type Zone = 'LOCAL' | 'ZONAL' | 'NATIONAL';
export type PayMode = 'COD' | 'UPI';

const STATE_BY_PREFIX: Record<string, string> = {
  '11': 'Delhi',
  '12': 'Haryana',
  '13': 'Haryana',
  '14': 'Punjab',
  '15': 'Punjab',
  '16': 'Chandigarh',
  '17': 'Himachal Pradesh',
  '18': 'Jammu Kashmir',
  '19': 'Jammu Kashmir',
  '20': 'Uttar Pradesh',
  '21': 'Uttar Pradesh',
  '22': 'Uttar Pradesh',
  '23': 'Uttar Pradesh',
  '24': 'Uttarakhand',
  '25': 'Uttar Pradesh',
  '26': 'Uttar Pradesh',
  '27': 'Uttar Pradesh',
  '28': 'Uttar Pradesh',
  '30': 'Rajasthan',
  '31': 'Rajasthan',
  '32': 'Rajasthan',
  '33': 'Rajasthan',
  '34': 'Rajasthan',
  '36': 'Gujarat',
  '37': 'Gujarat',
  '38': 'Gujarat',
  '39': 'Gujarat',
  '40': 'Maharashtra',
  '41': 'Maharashtra',
  '42': 'Maharashtra',
  '43': 'Maharashtra',
  '44': 'Maharashtra',
  '45': 'Madhya Pradesh',
  '46': 'Madhya Pradesh',
  '47': 'Madhya Pradesh',
  '48': 'Chhattisgarh',
  '49': 'Chhattisgarh',
  '50': 'Telangana',
  '51': 'Telangana',
  '52': 'Andhra Pradesh',
  '53': 'Andhra Pradesh',
  '56': 'Karnataka',
  '57': 'Karnataka',
  '58': 'Karnataka',
  '59': 'Karnataka',
  '60': 'Tamil Nadu',
  '61': 'Tamil Nadu',
  '62': 'Tamil Nadu',
  '63': 'Tamil Nadu',
  '64': 'Tamil Nadu',
  '67': 'Kerala',
  '68': 'Kerala',
  '69': 'Kerala',
  '70': 'West Bengal',
  '71': 'West Bengal',
  '72': 'West Bengal',
  '73': 'West Bengal',
  '74': 'West Bengal',
  '75': 'Odisha',
  '76': 'Odisha',
  '77': 'Assam',
  '78': 'Assam',
  '79': 'Assam',
  '80': 'Bihar',
  '81': 'Bihar',
  '82': 'Jharkhand',
  '83': 'Jharkhand',
  '84': 'Bihar',
  '85': 'Bihar',
  '90': 'Army Postal Service',
  '91': 'Army Postal Service',
  '92': 'Army Postal Service',
  '93': 'Army Postal Service',
  '94': 'Army Postal Service',
  '95': 'Army Postal Service',
};

export function getStateFromPincode(pin: string | number): string {
  return STATE_BY_PREFIX[String(pin).trim().substring(0, 2)] ?? 'Unknown';
}

export function getZone(sellerPin: string | number, buyerPin: string | number): Zone {
  const s = String(sellerPin).trim();
  const b = String(buyerPin).trim();
  if (s === b) return 'LOCAL';
  const sellerState = getStateFromPincode(s);
  const buyerState = getStateFromPincode(b);
  // Two "Unknown" states must not be treated as ZONAL
  if (sellerState !== 'Unknown' && sellerState === buyerState) return 'ZONAL';
  return 'NATIONAL';
}

export const getWeightSlab = (weightGrams: number): number =>
  Math.max(1, Math.ceil(weightGrams / 500));

interface RateRow {
  prepaid_charge: string;
  cod_percent: string;
  cod_charge_fixed: string;
}

export interface DeliveryChargeInput {
  sellerPin: string;
  toPin: string;
  weightGrams: number;
  orderAmount: number;
  mode?: PayMode;
}

export interface DeliveryChargeResult {
  zone: Zone;
  slab: number;
  prepaid: number;
  cod: number;
  total: number;
}

const cleanPrice = (v: unknown): number =>
  v ? Number(v.toString().replace(/[^0-9.]/g, '')) || 0 : 0;

export function applyFinalPricingLogic(
  product: { price: unknown; discount: unknown; delivery_charges: boolean },
  codPrice: number,
  upiPrice: number,
) {
  const price = cleanPrice(product.price);
  const discount = cleanPrice(product.discount);
  const hasDelivery = product.delivery_charges === true;

  const roundedCod = Math.round(codPrice || 0);
  const roundedUpi = Math.round(upiPrice || 0);

  let MRP = price + roundedCod;
  const onsalePrice = discount + roundedCod;
  if (onsalePrice > MRP) MRP = onsalePrice;

  const deliveryFee = hasDelivery ? roundedCod : 0;
  const finalPrice = onsalePrice + deliveryFee;

  return {
    MRP: Math.round(MRP),
    onsalePrice: Math.round(onsalePrice),
    upiDiscount: roundedUpi,
    deliveryFee: Math.round(deliveryFee),
    finalPrice: Math.round(finalPrice),
    codFinal: Math.round(finalPrice),
    upiFinal: Math.round(finalPrice - roundedUpi),
  };
}

/**
 * Standalone, reusable delivery charge service.
 * No dependency on products controller or cart; uses shared PrismaService.
 */
@Injectable()
export class DeliveryService {
  private readonly logger = new Logger(DeliveryService.name);

  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
  ) {}

  async getRateFromDB(zone: Zone, slab: number): Promise<RateRow | null> {
    const weightKg = Math.min(Math.max(slab, 1), 4) * 0.5;
    const rows = await this.prisma.$queryRaw<RateRow[]>(Prisma.sql`
      SELECT
        delivery_rates.prepaid_charges::text AS prepaid_charge,
        delivery_rates.cod_charge_percentage::text AS cod_percent,
        delivery_rates.cod_charges::text AS cod_charge_fixed
      FROM delivery_rates
      LEFT JOIN delivery_zones z ON z.id = delivery_rates.zone_id
      WHERE (UPPER(z.name) = ${zone} OR UPPER(delivery_rates.zone_id) = ${zone})
        AND (z.id IS NULL OR z.status = true)
        AND delivery_rates.status = true
        AND ${weightKg}::numeric >= delivery_rates.minimum_weight_kg
        AND ${weightKg}::numeric <= delivery_rates.maximum_weight_kg
        AND (delivery_rates.effective_from IS NULL OR delivery_rates.effective_from <= NOW())
        AND (delivery_rates.effective_to IS NULL OR delivery_rates.effective_to >= NOW())
      ORDER BY delivery_rates.minimum_weight_kg ASC
      LIMIT 1
    `);

    if (!rows.length) {
      this.logger.warn(`Rate not found in delivery_rates for zone=${zone}, slab=${slab}`);
      return null;
    }

    return rows[0];
  }

  async calculateDeliveryCharge(input: DeliveryChargeInput): Promise<DeliveryChargeResult> {
    const zone = getZone(input.sellerPin, input.toPin);
    const slab = Math.min(getWeightSlab(input.weightGrams), 4);
    const rate = await this.getRateFromDB(zone, slab);

    if (!rate) {
      return { zone, slab, prepaid: 0, cod: 0, total: 0 };
    }

    const prepaid = Number(rate.prepaid_charge) || 0;
    let cod = 0;
    if ((input.mode ?? 'COD') === 'COD') {
      const byPercent = (input.orderAmount * (Number(rate.cod_percent) || 0)) / 100;
      cod = Math.max(Number(rate.cod_charge_fixed) || 0, byPercent);
    }

    return {
      zone,
      slab,
      prepaid,
      cod,
      total: prepaid + cod,
    };
  }
}

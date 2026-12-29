import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import Razorpay from 'razorpay';

export interface CreateRazorpayOrderInput {
  amountPaise: number;
  currency?: 'INR';
  receipt: string;
  notes?: Record<string, string>;
}

export interface CreateRazorpayOrderResult {
  orderId: string;
  amount: number;
  currency: string;
}

export interface RazorpayPaymentSnapshot {
  id: string;
  orderId: string;
  status: string;
  amountPaise: number;
  currency: string;
}

export interface RazorpayOrderSnapshot {
  id: string;
  amountPaise: number;
  amountPaidPaise: number;
  amountDuePaise: number;
  currency: string;
  status: string;
  notes?: Record<string, string>;
}

/**
 * Encapsulates all Razorpay SDK interactions.
 * Reads RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET exclusively through ConfigService.
 */
@Injectable()
export class RazorpayService {
  private readonly logger = new Logger(RazorpayService.name);
  private client: Razorpay | null = null;
  private cachedKeyId = '';
  private cachedKeySecret = '';

  constructor(
    @Inject(ConfigService)
    private readonly configService: ConfigService,
  ) {}

  private getCredentials(): { keyId: string; keySecret: string } {
    const keyId = (this.configService.get<string>('RAZORPAY_KEY_ID') ?? '').trim();
    const keySecret = (this.configService.get<string>('RAZORPAY_KEY_SECRET') ?? '').trim();

    if (!keyId || !keySecret) {
      throw new ServiceUnavailableException({
        success: false,
        message: 'Payment gateway credentials are not configured',
        errors: [],
      });
    }

    return { keyId, keySecret };
  }

  /**
   * Fails early before any database write if Razorpay credentials are missing.
   */
  assertConfigured(): void {
    this.getCredentials();
  }

  /**
   * Returns only the public Razorpay Key ID (never the secret).
   */
  getKeyId(): string {
    return this.getCredentials().keyId;
  }

  private getClient(): Razorpay {
    const { keyId, keySecret } = this.getCredentials();
    if (!this.client || this.cachedKeyId !== keyId || this.cachedKeySecret !== keySecret) {
      this.client = new Razorpay({
        key_id: keyId,
        key_secret: keySecret,
      });
      this.cachedKeyId = keyId;
      this.cachedKeySecret = keySecret;
    }
    return this.client;
  }

  /**
   * Creates a Razorpay order for the given amount in paise.
   */
  async createOrder(input: CreateRazorpayOrderInput): Promise<CreateRazorpayOrderResult> {
    const client = this.getClient();
    const currency = input.currency ?? 'INR';
    const receipt = input.receipt.slice(0, 40);

    try {
      const order = await client.orders.create({
        amount: input.amountPaise,
        currency,
        receipt,
        notes: input.notes,
      });

      if (!order?.id) {
        throw new Error('Razorpay returned an order without an id');
      }

      return {
        orderId: String(order.id),
        amount: Number(order.amount ?? input.amountPaise),
        currency: String(order.currency ?? currency),
      };
    } catch (err) {
      const safeReason = err instanceof Error ? err.message : 'Order creation failed';
      this.logger.error(`Razorpay order creation failed for receipt=${receipt}: ${safeReason}`);
      throw new ServiceUnavailableException({
        success: false,
        message: 'Unable to initiate payment order right now. Please try again.',
        errors: [],
      });
    }
  }

  private safeCompareHex(expectedHex: string, suppliedSignature: string): boolean {
    const normalizedSupplied = (suppliedSignature ?? '').trim().toLowerCase();
    const expectedLower = expectedHex.toLowerCase();
    if (!normalizedSupplied) return false;
    const suppliedBuf = Buffer.from(normalizedSupplied, 'utf8');
    const expectedBuf = Buffer.from(expectedLower, 'utf8');
    if (suppliedBuf.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(suppliedBuf, expectedBuf);
  }

  /**
   * TEMPORARY SIGDEBUG helper: returns only the public key ID and the first 8 chars
   * of SHA-256 of the trimmed secret used by RazorpayService (never returns the secret).
   */
  getSignatureDebugInfo(): { keyId: string; secretSha256Prefix: string } {
    const { keyId, keySecret } = this.getCredentials();
    const secretSha256Prefix = crypto
      .createHash('sha256')
      .update(keySecret)
      .digest('hex')
      .slice(0, 8);
    return { keyId, secretSha256Prefix };
  }

  /**
   * Verifies Razorpay Checkout signature: HMAC SHA256("order_id|payment_id", RAZORPAY_KEY_SECRET).
   * Uses timing-safe comparison and never logs signatures or secrets.
   */
  verifySignature(orderId: string, paymentId: string, signature: string): boolean {
    const { keySecret } = this.getCredentials();
    const expected = crypto
      .createHmac('sha256', keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');
    return this.safeCompareHex(expected, signature);
  }

  /**
   * Verifies Razorpay webhook signature using RAZORPAY_WEBHOOK_SECRET against raw request body bytes.
   * Throws 503 if RAZORPAY_WEBHOOK_SECRET is not configured. Never logs secrets or raw bodies.
   */
  verifyWebhookSignature(rawBody: Buffer | string, signature: string): boolean {
    const webhookSecret = (this.configService.get<string>('RAZORPAY_WEBHOOK_SECRET') ?? '').trim();
    if (!webhookSecret) {
      throw new ServiceUnavailableException({
        success: false,
        message: 'Payment webhook secret is not configured',
        errors: [],
      });
    }
    const expected = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBody)
      .digest('hex');
    return this.safeCompareHex(expected, signature);
  }

  /**
   * Fetches live payment details directly from Razorpay API so backend never trusts client-claimed payment status/amount.
   */
  async fetchPayment(paymentId: string): Promise<RazorpayPaymentSnapshot> {
    const client = this.getClient();
    try {
      const payment = await client.payments.fetch(paymentId);
      return {
        id: String(payment.id ?? paymentId),
        orderId: String(payment.order_id ?? ''),
        status: String(payment.status ?? ''),
        amountPaise: Number(payment.amount ?? 0),
        currency: String(payment.currency ?? ''),
      };
    } catch (err) {
      const safeReason = err instanceof Error ? err.message : 'Payment lookup failed';
      this.logger.error(`Razorpay payment fetch failed for payment=${paymentId}: ${safeReason}`);
      throw new ServiceUnavailableException({
        success: false,
        message: 'Unable to verify payment status with Razorpay right now. Please try again.',
        errors: [],
      });
    }
  }

  /**
   * Fetches live order details directly from Razorpay API (read-only helper).
   */
  async fetchOrder(orderId: string): Promise<RazorpayOrderSnapshot> {
    const client = this.getClient();
    try {
      const order = await client.orders.fetch(orderId);
      const rawNotes = (order as { notes?: unknown }).notes;
      const notes: Record<string, string> = {};
      if (rawNotes && typeof rawNotes === 'object' && !Array.isArray(rawNotes)) {
        for (const [k, v] of Object.entries(rawNotes as Record<string, unknown>)) {
          if (v !== undefined && v !== null) {
            notes[k] = String(v);
          }
        }
      }
      return {
        id: String(order.id ?? orderId),
        amountPaise: Number(order.amount ?? 0),
        amountPaidPaise: Number(order.amount_paid ?? 0),
        amountDuePaise: Number(order.amount_due ?? 0),
        currency: String(order.currency ?? ''),
        status: String(order.status ?? ''),
        notes,
      };
    } catch (err) {
      const safeReason = err instanceof Error ? err.message : 'Order lookup failed';
      this.logger.error(`Razorpay order fetch failed for order=${orderId}: ${safeReason}`);
      throw new ServiceUnavailableException({
        success: false,
        message: 'Unable to fetch payment order details from Razorpay right now. Please try again.',
        errors: [],
      });
    }
  }

  /**
   * Fetches payments associated with an order from Razorpay API (used for order.paid webhook validation).
   */
  async fetchOrderPayments(orderId: string): Promise<RazorpayPaymentSnapshot[]> {
    const client = this.getClient();
    try {
      const res = await client.orders.fetchPayments(orderId);
      const items = Array.isArray(res?.items) ? res.items : [];
      return items.map((payment) => ({
        id: String(payment.id ?? ''),
        orderId: String(payment.order_id ?? orderId),
        status: String(payment.status ?? ''),
        amountPaise: Number(payment.amount ?? 0),
        currency: String(payment.currency ?? ''),
      }));
    } catch (err) {
      const safeReason = err instanceof Error ? err.message : 'Order payments lookup failed';
      this.logger.error(`Razorpay order payments fetch failed for order=${orderId}: ${safeReason}`);
      throw new ServiceUnavailableException({
        success: false,
        message: 'Unable to verify order payment details with Razorpay right now.',
        errors: [],
      });
    }
  }
}

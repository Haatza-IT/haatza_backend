import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { RazorpayService } from '../razorpay/razorpay.service';
import { NestPassBookingService } from './nest-pass-booking.service';

const BATCH_SIZE = 50;
const MAX_EXPIRY_BATCHES = 10;
const EXPIRY_MINUTES = 30;
const STALE_AUTHORIZED_WARN_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class NestPassBookingWalletExpiryJob {
  private readonly logger = new Logger(NestPassBookingWalletExpiryJob.name);
  private running = false;
  private readonly loggedStaleAuthorized = new Set<string>();

  constructor(
    @Inject(RazorpayService) private readonly razorpay: RazorpayService,
    @Inject(NestPassBookingService) private readonly passBookingService: NestPassBookingService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async run(): Promise<void> {
    if (process.env.PAYMENT_RECONCILE_ENABLED === 'false') return;
    if (this.running) return;
    this.running = true;

    try {
      await this.releaseExpiredReservations();
    } catch (err) {
      this.logger.error(
        `Pass wallet expiry sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
    }
  }

  private async releaseExpiredReservations(): Promise<void> {
    let offset = 0;

    for (let batch = 0; batch < MAX_EXPIRY_BATCHES; batch++) {
      const expired = await this.passBookingService.listExpiredPassWalletReservations(
        EXPIRY_MINUTES,
        BATCH_SIZE,
        offset,
      );
      if (expired.length === 0) return;

      let skippedCount = 0;
      for (const b of expired) {
        try {
          if (b.orderId) {
            const payments = await this.razorpay.fetchOrderPayments(b.orderId);
            const hasCaptured = payments.some((p) => p.status.toLowerCase() === 'captured');
            const hasAuthorized = payments.some((p) => p.status.toLowerCase() === 'authorized');

            if (hasCaptured || hasAuthorized) {
              skippedCount += 1;
              if (
                hasAuthorized &&
                !hasCaptured &&
                b.createdAt &&
                Date.now() - new Date(b.createdAt).getTime() > STALE_AUTHORIZED_WARN_MS &&
                !this.loggedStaleAuthorized.has(b.bookingId)
              ) {
                this.loggedStaleAuthorized.add(b.bookingId);
                this.logger.warn(
                  `Authorized Razorpay payment uncaptured for >24h on pass booking ${b.bookingId} (orderId=${b.orderId}); wallet reservation kept active`,
                );
              }
              continue; // Never restore if Razorpay has a captured or authorized payment
            }
          }

          const released = await this.passBookingService.releasePassWalletReservation(
            b.bookingId,
            'pass_wallet_expiry_job',
            true,
          );
          if (released) {
            this.loggedStaleAuthorized.delete(b.bookingId);
            this.logger.log(`Released expired pass wallet reservation for booking ${b.bookingId}`);
          } else {
            skippedCount += 1;
          }
        } catch (err) {
          skippedCount += 1;
          this.logger.error(
            `Pass wallet reservation release failed for booking ${b.bookingId}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      if (expired.length < BATCH_SIZE) return;
      offset += skippedCount;
    }
  }
}

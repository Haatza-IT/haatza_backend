import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RazorpayService } from '../razorpay/razorpay.service';
import {
  paiseToDecimalString,
  paiseToNumber,
  parseAmountToPaise,
  type InitiateWalletPaymentDto,
} from './dto/initiate-wallet-payment.dto';
import type { VerifyWalletPaymentDto } from './dto/verify-wallet-payment.dto';
import type {
  WalletInitiateResponse,
  WalletVerifyResponse,
} from './interfaces/wallet-payment.interface';

interface LockedWalletRow {
  wallet_id: string;
  user_id: string;
  balance: string;
  currency: string;
  status: boolean;
}

interface WalletTxRow {
  id: string;
  wallet_id: string;
  type: string;
  amount: string;
  currency: string;
  balance_before: string;
  balance_after: string;
  status: string;
  razorpay_order_id: string | null;
  payment_id: string | null;
  payment_mode: string | null;
}

const buildWalletReceipt = (walletId: string): string => {
  const cleanId = walletId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20);
  const ts = Date.now().toString(36);
  return `wal_${cleanId}_${ts}`.slice(0, 40);
};

@Injectable()
export class WalletPaymentService {
  private readonly logger = new Logger(WalletPaymentService.name);

  constructor(
    @Inject(PrismaService)
    private readonly prisma: PrismaService,
    @Inject(RazorpayService)
    private readonly razorpayService: RazorpayService,
  ) {}

  /* ================================================================== */
  /* Shared validation helpers                                          */
  /* ================================================================== */

  private async assertUserExists(userId: string): Promise<void> {
    const user = await this.prisma.userMaster.findUnique({
      where: { userId },
      select: { userId: true },
    });
    if (!user) {
      throw new NotFoundException({
        success: false,
        message: 'User not found',
        errors: [{ field: 'user_id', message: 'Invalid user_id' }],
      });
    }
  }

  private async fetchWallet(
    client: PrismaService | Prisma.TransactionClient,
    walletId: string,
    forUpdate = false,
  ): Promise<LockedWalletRow | null> {
    const lockClause = forUpdate ? Prisma.sql`FOR UPDATE` : Prisma.sql``;
    const rows = await client.$queryRaw<LockedWalletRow[]>(Prisma.sql`
      SELECT wallet_id,
             user_id,
             balance::text AS balance,
             currency,
             status
      FROM public.wallet
      WHERE wallet_id = ${walletId}
      LIMIT 1
      ${lockClause}
    `);
    return rows[0] ?? null;
  }

  private assertWalletValidForUser(
    wallet: LockedWalletRow | null,
    userId: string,
    requireActive = true,
  ): LockedWalletRow {
    if (!wallet) {
      throw new NotFoundException({
        success: false,
        message: 'Wallet not found',
        errors: [{ field: 'wallet_id', message: 'Invalid wallet_id' }],
      });
    }

    if (wallet.user_id !== userId) {
      throw new ForbiddenException({
        success: false,
        message: 'Wallet does not belong to the supplied user',
        errors: [{ field: 'wallet_id', message: 'Wallet ownership mismatch' }],
      });
    }

    if (requireActive && wallet.status !== true) {
      throw new BadRequestException({
        success: false,
        message: 'Wallet is inactive',
        errors: [{ field: 'wallet_id', message: 'Wallet is not active' }],
      });
    }

    return wallet;
  }

  private async fetchTransaction(
    client: PrismaService | Prisma.TransactionClient,
    transactionId: string,
    walletId: string,
    forUpdate = false,
  ): Promise<WalletTxRow | null> {
    const lockClause = forUpdate ? Prisma.sql`FOR UPDATE` : Prisma.sql``;
    const rows = await client.$queryRaw<WalletTxRow[]>(Prisma.sql`
      SELECT id::text              AS id,
             wallet_id,
             type,
             amount::text          AS amount,
             currency,
             balance_before::text  AS balance_before,
             balance_after::text   AS balance_after,
             status,
             razorpay_order_id,
             payment_id,
             payment_mode
      FROM public.wallet_transactions
      WHERE id = ${transactionId}::uuid
        AND wallet_id = ${walletId}
      LIMIT 1
      ${lockClause}
    `);
    return rows[0] ?? null;
  }

  private parseStoredBalanceOrThrow(raw: string, field: string): bigint {
    const paise = parseAmountToPaise(raw);
    if (paise === null) {
      throw new BadRequestException({
        success: false,
        message: `Invalid stored ${field} precision`,
        errors: [],
      });
    }
    return paise;
  }

  /* ================================================================== */
  /* API 1: POST /api/wallet-payment/initiate_wallet_payment            */
  /* ================================================================== */

  async initiateWalletPayment(
    dto: InitiateWalletPaymentDto,
  ): Promise<{ httpStatus: 200 | 400; body: WalletInitiateResponse }> {
    const amountPaise = parseAmountToPaise(dto.amount);
    if (amountPaise === null || amountPaise <= 0n) {
      throw new BadRequestException({
        success: false,
        message: 'amount must be greater than zero',
        errors: [{ field: 'amount', message: 'Invalid amount' }],
      });
    }

    // 1. Validate user exists in user_masters
    await this.assertUserExists(dto.user_id);

    if (dto.type === 'credit') {
      return this.initiateCredit(dto, amountPaise);
    }

    return this.initiateDebit(dto, amountPaise);
  }

  private async initiateCredit(
    dto: InitiateWalletPaymentDto,
    amountPaise: bigint,
  ): Promise<{ httpStatus: 200; body: WalletInitiateResponse }> {
    // Validate wallet before creating Razorpay order
    const walletCheck = this.assertWalletValidForUser(
      await this.fetchWallet(this.prisma, dto.wallet_id, false),
      dto.user_id,
      true,
    );

    if (walletCheck.currency.toUpperCase() !== dto.currency) {
      throw new BadRequestException({
        success: false,
        message: `Currency mismatch: wallet currency is ${walletCheck.currency}`,
        errors: [{ field: 'currency', message: 'Currency does not match wallet' }],
      });
    }

    if (dto.currency !== 'INR') {
      throw new BadRequestException({
        success: false,
        message: 'Only INR currency is supported for Razorpay wallet recharge',
        errors: [{ field: 'currency', message: 'Unsupported currency' }],
      });
    }

    this.razorpayService.assertConfigured();

    // Create Razorpay order outside any DB lock
    const order = await this.razorpayService.createOrder({
      amountPaise: Number(amountPaise),
      currency: 'INR',
      receipt: buildWalletReceipt(dto.wallet_id),
      notes: {
        wallet_id: dto.wallet_id,
        user_id: dto.user_id,
        purpose: dto.purpose.slice(0, 100),
      },
    });

    const amountDecimal = paiseToDecimalString(amountPaise);

    // Record initiated transaction atomically with latest wallet balance (balance is NOT changed)
    const txResult = await this.prisma.$transaction(async (tx) => {
      const lockedWallet = this.assertWalletValidForUser(
        await this.fetchWallet(tx, dto.wallet_id, true),
        dto.user_id,
        true,
      );

      if (lockedWallet.currency.toUpperCase() !== dto.currency) {
        throw new BadRequestException({
          success: false,
          message: `Currency mismatch: wallet currency is ${lockedWallet.currency}`,
          errors: [{ field: 'currency', message: 'Currency does not match wallet' }],
        });
      }

      const currentBalancePaise = this.parseStoredBalanceOrThrow(lockedWallet.balance, 'balance');
      const currentBalanceDecimal = paiseToDecimalString(currentBalancePaise);

      const inserted = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        INSERT INTO public.wallet_transactions (
          wallet_id,
          type,
          amount,
          currency,
          balance_before,
          balance_after,
          status,
          purpose,
          razorpay_order_id,
          payment_mode,
          initiated_by,
          created_by,
          updated_by,
          created_at,
          updated_at
        ) VALUES (
          ${lockedWallet.wallet_id},
          'credit',
          ${amountDecimal}::numeric,
          ${dto.currency},
          ${currentBalanceDecimal}::numeric,
          ${currentBalanceDecimal}::numeric,
          'initiated',
          ${dto.purpose},
          ${order.orderId},
          'razorpay',
          ${dto.initiated_by},
          ${dto.created_by},
          ${dto.updated_by},
          NOW(),
          NOW()
        )
        RETURNING id::text AS id
      `);

      return {
        transactionId: inserted[0].id,
        balancePaise: currentBalancePaise,
      };
    });

    return {
      httpStatus: 200,
      body: {
        success: true,
        message: 'Wallet credit payment initiated successfully',
        data: {
          transaction_id: txResult.transactionId,
          wallet_id: dto.wallet_id,
          type: 'credit',
          amount: paiseToNumber(amountPaise),
          currency: dto.currency,
          balance_before: paiseToNumber(txResult.balancePaise),
          balance_after: paiseToNumber(txResult.balancePaise),
          status: 'initiated',
          payment_mode: 'razorpay',
          razorpay_order_id: order.orderId,
          razorpay_key_id: this.razorpayService.getKeyId(),
        },
      },
    };
  }

  private async initiateDebit(
    dto: InitiateWalletPaymentDto,
    amountPaise: bigint,
  ): Promise<{ httpStatus: 200 | 400; body: WalletInitiateResponse }> {
    const amountDecimal = paiseToDecimalString(amountPaise);

    // Direct wallet deduction inside one transaction with row lock (FOR UPDATE)
    return this.prisma.$transaction(async (tx) => {
      const lockedWallet = this.assertWalletValidForUser(
        await this.fetchWallet(tx, dto.wallet_id, true),
        dto.user_id,
        true,
      );

      if (lockedWallet.currency.toUpperCase() !== dto.currency) {
        throw new BadRequestException({
          success: false,
          message: `Currency mismatch: wallet currency is ${lockedWallet.currency}`,
          errors: [{ field: 'currency', message: 'Currency does not match wallet' }],
        });
      }

      const currentBalancePaise = this.parseStoredBalanceOrThrow(lockedWallet.balance, 'balance');

      if (currentBalancePaise < amountPaise) {
        return {
          httpStatus: 400 as const,
          body: {
            success: false as const,
            message: 'Insufficient wallet balance' as const,
            data: {
              wallet_id: lockedWallet.wallet_id,
              available_balance: paiseToNumber(currentBalancePaise),
              requested_amount: paiseToNumber(amountPaise),
            },
          },
        };
      }

      const newBalancePaise = currentBalancePaise - amountPaise;
      const currentBalanceDecimal = paiseToDecimalString(currentBalancePaise);
      const newBalanceDecimal = paiseToDecimalString(newBalancePaise);

      // Update wallet balance atomically (DB also enforces CHECK balance >= 0)
      const updatedWallet = await tx.$queryRaw<{ wallet_id: string }[]>(Prisma.sql`
        UPDATE public.wallet
        SET balance = ${newBalanceDecimal}::numeric,
            updated_by = ${dto.updated_by},
            updated_at = NOW()
        WHERE wallet_id = ${lockedWallet.wallet_id}
          AND balance >= ${amountDecimal}::numeric
        RETURNING wallet_id
      `);

      if (updatedWallet.length === 0) {
        return {
          httpStatus: 400 as const,
          body: {
            success: false as const,
            message: 'Insufficient wallet balance' as const,
            data: {
              wallet_id: lockedWallet.wallet_id,
              available_balance: paiseToNumber(currentBalancePaise),
              requested_amount: paiseToNumber(amountPaise),
            },
          },
        };
      }

      // Insert completed debit transaction
      const inserted = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        INSERT INTO public.wallet_transactions (
          wallet_id,
          type,
          amount,
          currency,
          balance_before,
          balance_after,
          status,
          purpose,
          razorpay_order_id,
          payment_id,
          payment_mode,
          initiated_by,
          created_by,
          updated_by,
          created_at,
          updated_at
        ) VALUES (
          ${lockedWallet.wallet_id},
          'debit',
          ${amountDecimal}::numeric,
          ${dto.currency},
          ${currentBalanceDecimal}::numeric,
          ${newBalanceDecimal}::numeric,
          'paid',
          ${dto.purpose},
          NULL,
          NULL,
          'wallet',
          ${dto.initiated_by},
          ${dto.created_by},
          ${dto.updated_by},
          NOW(),
          NOW()
        )
        RETURNING id::text AS id
      `);

      return {
        httpStatus: 200 as const,
        body: {
          success: true as const,
          message: 'Wallet debit successful' as const,
          data: {
            transaction_id: inserted[0].id,
            wallet_id: lockedWallet.wallet_id,
            type: 'debit' as const,
            amount: paiseToNumber(amountPaise),
            currency: dto.currency,
            balance_before: paiseToNumber(currentBalancePaise),
            balance_after: paiseToNumber(newBalancePaise),
            status: 'paid' as const,
            payment_mode: 'wallet' as const,
            payment_id: null,
            razorpay_order_id: null,
          },
        },
      };
    });
  }

  /* ================================================================== */
  /* API 2: POST /api/wallet-payment/verify_wallet_payment              */
  /* ================================================================== */

  async verifyWalletPayment(dto: VerifyWalletPaymentDto): Promise<WalletVerifyResponse> {
    // 1. Validate user and wallet ownership
    await this.assertUserExists(dto.user_id);
    this.assertWalletValidForUser(
      await this.fetchWallet(this.prisma, dto.wallet_id, false),
      dto.user_id,
      true,
    );

    // 2. Fetch transaction by transaction_id and wallet_id
    const txRow = await this.fetchTransaction(this.prisma, dto.transaction_id, dto.wallet_id, false);
    if (!txRow) {
      throw new NotFoundException({
        success: false,
        message: 'Wallet transaction not found',
        errors: [{ field: 'transaction_id', message: 'Invalid transaction_id for this wallet' }],
      });
    }

    const txType = (txRow.type ?? '').trim().toLowerCase();
    if (txType === 'debit') {
      throw new BadRequestException({
        success: false,
        message: 'Debit transactions are completed during initiation and cannot be verified',
        errors: [{ field: 'transaction_id', message: 'Cannot verify debit transaction' }],
      });
    }
    if (txType !== 'credit') {
      throw new BadRequestException({
        success: false,
        message: 'Only credit transactions can be verified',
        errors: [{ field: 'transaction_id', message: 'Invalid transaction type' }],
      });
    }

    const storedOrderId = (txRow.razorpay_order_id ?? '').trim();
    if (!storedOrderId || storedOrderId !== dto.razorpay_order_id) {
      throw new BadRequestException({
        success: false,
        message: 'razorpay_order_id does not match wallet transaction',
        errors: [{ field: 'razorpay_order_id', message: 'Order ID mismatch' }],
      });
    }

    const txStatus = (txRow.status ?? '').trim().toLowerCase();
    const storedPaymentId = (txRow.payment_id ?? '').trim();

    // 3. Verify HMAC-SHA256 signature using stored order ID
    const isSignatureValid = this.razorpayService.verifySignature(
      storedOrderId,
      dto.razorpay_payment_id,
      dto.razorpay_signature,
    );
    if (!isSignatureValid) {
      const sigDebug = this.razorpayService.getSignatureDebugInfo();
      this.logger.warn(
        `SIGDEBUG ${JSON.stringify({
          endpoint: 'POST /verify-wallet-payment',
          key_id: sigDebug.keyId,
          secret_sha256_prefix: sigDebug.secretSha256Prefix,
          transaction_id: txRow.id,
          order_id: storedOrderId,
          payment_id: dto.razorpay_payment_id,
          signature: dto.razorpay_signature,
        })}`,
      );
      this.logger.warn(`Invalid Razorpay wallet signature rejected for tx=${txRow.id}`);
      throw new BadRequestException({
        success: false,
        message: 'Invalid payment signature',
        errors: [{ field: 'razorpay_signature', message: 'Signature verification failed' }],
      });
    }

    // 4. Already completed credit transaction -> idempotent response without re-crediting
    if (txStatus === 'paid') {
      if (storedPaymentId && storedPaymentId !== dto.razorpay_payment_id) {
        throw new BadRequestException({
          success: false,
          message: 'This wallet transaction is already paid with a different payment ID',
          errors: [{ field: 'razorpay_payment_id', message: 'Payment ID mismatch' }],
        });
      }
      const existingAfterPaise = this.parseStoredBalanceOrThrow(txRow.balance_after, 'balance_after');
      return {
        success: true,
        message: 'This wallet transaction has already been completed',
        data: {
          transaction_id: txRow.id,
          wallet_id: txRow.wallet_id,
          type: 'credit',
          status: 'paid',
          balance_after: paiseToNumber(existingAfterPaise),
        },
      };
    }

    if (txStatus !== 'initiated') {
      throw new BadRequestException({
        success: false,
        message: `Wallet transaction is not eligible for verification (status: ${txRow.status})`,
        errors: [{ field: 'transaction_id', message: 'Transaction not in initiated state' }],
      });
    }

    const txAmountPaise = this.parseStoredBalanceOrThrow(txRow.amount, 'amount');
    if (txAmountPaise <= 0n) {
      throw new BadRequestException({
        success: false,
        message: 'Stored transaction amount must be greater than zero',
        errors: [],
      });
    }

    // 5. Fetch live payment directly from Razorpay OUTSIDE any DB transaction
    const rzPayment = await this.razorpayService.fetchPayment(dto.razorpay_payment_id);

    if (rzPayment.id !== dto.razorpay_payment_id) {
      throw new BadRequestException({
        success: false,
        message: 'Payment ID does not match Razorpay payment record',
        errors: [{ field: 'razorpay_payment_id', message: 'Payment ID mismatch' }],
      });
    }

    if (rzPayment.orderId !== storedOrderId) {
      throw new BadRequestException({
        success: false,
        message: 'Payment does not belong to the expected wallet order',
        errors: [{ field: 'razorpay_payment_id', message: 'Order ID mismatch on Razorpay' }],
      });
    }

    if (rzPayment.currency.toUpperCase() !== txRow.currency.toUpperCase()) {
      throw new BadRequestException({
        success: false,
        message: 'Payment currency does not match wallet transaction currency',
        errors: [{ field: 'razorpay_payment_id', message: 'Currency mismatch' }],
      });
    }

    if (BigInt(rzPayment.amountPaise) !== txAmountPaise) {
      throw new BadRequestException({
        success: false,
        message: 'Payment amount does not match wallet transaction amount',
        errors: [{ field: 'razorpay_payment_id', message: 'Amount mismatch' }],
      });
    }

    if (rzPayment.status === 'authorized') {
      throw new BadRequestException({
        success: false,
        message: 'Payment is authorized but not captured yet. Please retry once captured.',
        errors: [{ field: 'razorpay_payment_id', message: 'Payment not captured yet' }],
      });
    }

    if (rzPayment.status !== 'captured') {
      throw new BadRequestException({
        success: false,
        message: `Payment is not captured (status: ${rzPayment.status || 'unknown'})`,
        errors: [{ field: 'razorpay_payment_id', message: 'Payment not captured' }],
      });
    }

    // 6. Atomically lock transaction + wallet, recalculate balance from latest value, update both
    return this.prisma.$transaction(async (tx) => {
      const lockedTx = await this.fetchTransaction(tx, dto.transaction_id, dto.wallet_id, true);
      if (!lockedTx) {
        throw new NotFoundException({
          success: false,
          message: 'Wallet transaction not found',
          errors: [],
        });
      }

      const lockedStatus = (lockedTx.status ?? '').trim().toLowerCase();
      const lockedPaymentId = (lockedTx.payment_id ?? '').trim();
      if (lockedStatus === 'paid') {
        if (lockedPaymentId && lockedPaymentId !== dto.razorpay_payment_id) {
          throw new BadRequestException({
            success: false,
            message: 'This wallet transaction is already paid with a different payment ID',
            errors: [{ field: 'razorpay_payment_id', message: 'Payment ID mismatch' }],
          });
        }
        const existingAfterPaise = this.parseStoredBalanceOrThrow(lockedTx.balance_after, 'balance_after');
        return {
          success: true as const,
          message: 'This wallet transaction has already been completed' as const,
          data: {
            transaction_id: lockedTx.id,
            wallet_id: lockedTx.wallet_id,
            type: 'credit' as const,
            status: 'paid' as const,
            balance_after: paiseToNumber(existingAfterPaise),
          },
        };
      }

      if ((lockedTx.type ?? '').trim().toLowerCase() !== 'credit' || lockedStatus !== 'initiated') {
        throw new ConflictException({
          success: false,
          message: 'Wallet transaction state changed concurrently. Please retry.',
          errors: [],
        });
      }

      if ((lockedTx.razorpay_order_id ?? '').trim() !== storedOrderId) {
        throw new BadRequestException({
          success: false,
          message: 'razorpay_order_id does not match wallet transaction',
          errors: [{ field: 'razorpay_order_id', message: 'Order ID mismatch' }],
        });
      }

      const lockedWallet = this.assertWalletValidForUser(
        await this.fetchWallet(tx, dto.wallet_id, true),
        dto.user_id,
        true,
      );

      // Always calculate from the latest locked wallet balance (never stale balance_before)
      const latestBalancePaise = this.parseStoredBalanceOrThrow(lockedWallet.balance, 'balance');
      const newBalancePaise = latestBalancePaise + txAmountPaise;
      const latestBalanceDecimal = paiseToDecimalString(latestBalancePaise);
      const newBalanceDecimal = paiseToDecimalString(newBalancePaise);

      const updatedTxRows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        UPDATE public.wallet_transactions
        SET status = 'paid',
            balance_before = ${latestBalanceDecimal}::numeric,
            balance_after = ${newBalanceDecimal}::numeric,
            payment_id = ${dto.razorpay_payment_id},
            razorpay_order_id = ${storedOrderId},
            payment_mode = 'razorpay',
            updated_by = ${dto.updated_by},
            updated_at = NOW()
        WHERE id = ${lockedTx.id}::uuid
          AND wallet_id = ${lockedWallet.wallet_id}
          AND type = 'credit'
          AND status = 'initiated'
        RETURNING id::text AS id
      `);

      if (updatedTxRows.length === 0) {
        throw new ConflictException({
          success: false,
          message: 'Wallet transaction state changed concurrently. Please retry.',
          errors: [],
        });
      }

      await tx.$executeRaw(Prisma.sql`
        UPDATE public.wallet
        SET balance = ${newBalanceDecimal}::numeric,
            updated_by = ${dto.updated_by},
            updated_at = NOW()
        WHERE wallet_id = ${lockedWallet.wallet_id}
      `);

      return {
        success: true as const,
        message: 'Wallet credit payment verified successfully' as const,
        data: {
          transaction_id: lockedTx.id,
          wallet_id: lockedWallet.wallet_id,
          type: 'credit' as const,
          amount: paiseToNumber(txAmountPaise),
          currency: lockedTx.currency,
          balance_before: paiseToNumber(latestBalancePaise),
          balance_after: paiseToNumber(newBalancePaise),
          status: 'paid' as const,
          payment_mode: 'razorpay' as const,
          razorpay_order_id: storedOrderId,
          payment_id: dto.razorpay_payment_id,
        },
      };
    });
  }
}

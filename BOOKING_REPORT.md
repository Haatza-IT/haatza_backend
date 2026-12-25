# HAATZA Backend — Booking System Report (`BOOKING_REPORT.md`)

> **Scope:** Read-only code inspection of `d:\Complete Haatza projects\haatza_backend` (NestJS 12 + TypeScript + PostgreSQL + Prisma 7). No code was modified, no migrations were run, and no database writes were executed. All passwords, API keys, tokens, and customer personal data are excluded. Where a feature or file does not exist in this repository, it is explicitly marked **`NOT FOUND`**.

---

## 1. All Files Related to Bookings

### Core Booking Modules
- **Customer Bookings List (`src/modules/bookings/`):**
  - `src/modules/bookings/bookings.controller.ts`
  - `src/modules/bookings/bookings.module.ts`
  - `src/modules/bookings/bookings.service.ts`
  - `src/modules/bookings/bookings.types.ts`
  - `src/modules/bookings/dto/bookings.dto.ts`
- **NEST Booking Engine (`src/modules/nest-booking/`):**
  - `src/modules/nest-booking/nest-booking.controller.ts`
  - `src/modules/nest-booking/nest-booking.module.ts`
  - `src/modules/nest-booking/nest-booking.schema.ts`
  - `src/modules/nest-booking/nest-booking.service.ts` *(3,169 lines — availability, initiate, verify, webhook, assignment, status updater, internal reschedule)*
  - `src/modules/nest-booking/nest-booking.types.ts`
  - `src/modules/nest-booking/nest-booking-payment-reconcile.job.ts` *(cron every minute)*
- **Booking Details (`src/modules/nestbooking-details/`):**
  - `src/modules/nestbooking-details/nestbooking-details.controller.ts`
  - `src/modules/nestbooking-details/nestbooking-details.module.ts`
  - `src/modules/nestbooking-details/nestbooking-details.service.ts`
  - `src/modules/nestbooking-details/nestbooking-details.mapper.ts`
  - `src/modules/nestbooking-details/nestbooking-details.types.ts`
  - `src/modules/nestbooking-details/dto/nestbooking-details.dto.ts`

### Pass Booking Modules
- `src/modules/nest-pass-booking/`: `nest-pass-booking.controller.ts`, `nest-pass-booking.module.ts`, `nest-pass-booking.schema.ts`, `nest-pass-booking.service.ts`, `nest-pass-booking.types.ts`
- `src/modules/userpassbookinglist/`: `userpassbookinglist.controller.ts`, `userpassbookinglist.module.ts`, `userpassbookinglist.schema.ts`, `userpassbookinglist.service.ts`
- `src/modules/userpassbookingdetails/`: `userpassbookingdetails.controller.ts`, `userpassbookingdetails.module.ts`, `userpassbookingdetails.schema.ts`, `userpassbookingdetails.service.ts`

### Expert Assignment, Reschedule & Lifecycle Modules
- **Reschedule (`src/modules/nest-expert-reschedule/`):** `reschedule.controller.ts`, `reschedule.module.ts`, `reschedule.dto.ts`, `reschedule.service.ts`, `reschedule.availability.ts`
- **Start Travel (`src/modules/nest-expert-start-travel/`):** `nest-expert-start-travel.controller.ts`, `nest-expert-start-travel.module.ts`, `nest-expert-start-travel.service.ts`, `nest-expert-start-travel.types.ts`
- **Live Location (`src/modules/expert-location/`):** `expert-location.controller.ts`, `expert-location.module.ts`, `expert-location.service.ts`, `location.utils.ts`, `dto/send-location.dto.ts`
- **Arrived (`src/modules/arrived/`):** `arrived.controller.ts`, `arrived.module.ts`, `arrived.dto.ts`, `arrived.service.ts`
- **Visit Selfie (`src/modules/visit-selfie/`):** `visit-selfie.controller.ts`, `visit-selfie.module.ts`, `visit-selfie.service.ts`
- **Start Service (`src/modules/start-service/`):** `start-service.controller.ts`, `start-service.module.ts`, `start-service.dto.ts`, `start-service.service.ts`
- **Complete (`src/modules/complete/`):** `complete.controller.ts`, `complete.module.ts`, `complete.service.ts`
- **Expert Job Lists & Details:**
  - `src/modules/expert-joblist/`: `expert-joblist.controller.ts`, `expert-joblist.module.ts`, `expert-joblist.schema.ts`, `expert-joblist.service.ts`
  - `src/modules/expertjoblistdetails/`: `expertjoblistdetails.controller.ts`, `expertjoblistdetails.module.ts`, `expertjoblistdetails.schema.ts`, `expertjoblistdetails.service.ts`
- **Customer Tracking & Socket:**
  - `src/modules/customer-tracking/`: `customer-tracking.controller.ts`, `customer-tracking.module.ts`, `customer-tracking.service.ts`
  - `src/modules/tracking-socket/`: `tracking-socket.module.ts`, `tracking.gateway.ts`
- **Tips (`src/modules/tips/`):** `tips.controller.ts`, `tips.module.ts`, `tips.service.ts`, `dto/tips-initiate-booking.dto.ts`, `dto/tips-verify-payment.dto.ts`, `interfaces/tips.interface.ts`
- **Wallet (`src/modules/wallet-payment/`, `src/modules/checkuserwallet/`):**
  - `wallet-payment.controller.ts`, `wallet-payment.module.ts`, `wallet-payment.service.ts`, `dto/initiate-wallet-payment.dto.ts`, `dto/verify-wallet-payment.dto.ts`, `interfaces/wallet-payment.interface.ts`
  - `checkuserwallet.controller.ts`, `checkuserwallet.module.ts`, `checkuserwallet.service.ts`, `dto/checkuserwallet.dto.ts`
- **Razorpay (`src/modules/razorpay/`):** `razorpay.module.ts`, `razorpay.service.ts`
- **Reviews:** `src/modules/expert-review/`, `src/modules/user-nest-booking-review/`
- **Dashboard / Area / Society Availability:** `src/modules/nest-dashboard/nest-dashboard.service.ts`, `src/modules/society/society.service.ts`, `src/modules/nest-areas/nest-areas.service.ts`

### Shared Guards, Filters, Pipes & Helpers
- `src/common/utils/booking-status.ts`
- `src/common/guards/member-auth.guard.ts`
- `src/common/guards/expert-auth.guard.ts`
- `src/common/guards/admin-auth.guard.ts`
- `src/common/pipes/zod-validation.pipe.ts`
- `src/common/filters/http-exception.filter.ts`
- `src/common/redis/redis.module.ts`

### Explicitly Not Found Modules
- **Standalone Cancel Booking API/module:** `NOT FOUND` *(only internal `NestBookingService.updateBookingStatus()` at `src/modules/nest-booking/nest-booking.service.ts:2332` supports `'cancelled'`)*
- **Standalone Refund API/module:** `NOT FOUND` *(only boolean read fields `refund_status`, `refund_initiated` exist in `nestbooking-details.mapper.ts:102-103,203-204`)*
- **Standalone Available Experts / Admin Manual Assign API/module:** `NOT FOUND` *(expert selection runs automatically inside `assignExpertAtomicallyTx()` at `nest-booking.service.ts:2681` and `reschedule.service.ts:132-183`)*

---

## 2. Every Booking-Related API

| # | Method & URL | Controller | Service | Guard | Request / Query | Response Summary |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `GET /nest-booking/availability` | `nest-booking.controller.ts:39` | `nest-booking.service.ts:271` | None | Query: `user_id`, `society_id`, `date?`, `duration?` (`nestAvailabilityQuerySchema`) | `{ success: true, data: NestAvailabilityData }` |
| 2 | `POST /initiatebooking` *(alias: `/nest-booking/initiatebooking`)* | `nest-booking.controller.ts:53` | `nest-booking.service.ts` | `MemberAuthGuard` | Body: `initiateBookingSchema` | `201` `{ success, message, data: InitiateBookingData }` |
| 3 | `POST /verifypayment` *(alias: `/nest-booking/verifypayment`)* | `nest-booking.controller.ts:73` | `nest-booking.service.ts:1474` | `MemberAuthGuard` | Body: `verifyPaymentSchema` | `200` `{ success, message, data: VerifyPaymentData }` |
| 4 | `POST /razorpay/webhook` *(alias: `/webhook/razorpay`)* | `nest-booking.controller.ts:97` | `nest-booking.service.ts:1645` | Razorpay HMAC signature (`x-razorpay-signature`) | Raw JSON Buffer | `200` `{ success, message }` |
| 5 | `GET /nest-bookings` | `bookings.controller.ts:61` | `bookings.service.ts:15` | `MemberAuthGuard` | Query: `page?`, `limit?`, `booking_date?`, `status_label?`, `user_id?` (`getBookingsQuerySchema`) | `200` `{ success, message, data: { bookings, pagination } }` |
| 6 | `GET /nestbooking-details` | `nestbooking-details.controller.ts:46` | `nestbooking-details.service.ts:27` | `MemberAuthGuard` | Query: `table_id` (UUID matching `booking_id`) | `200` `{ success, message, data: NestBookingDetails }` (54 fields incl. `otp`) |
| 7 | `POST /initiate-pass-booking` | `nest-pass-booking.controller.ts:37` | `nest-pass-booking.service.ts` | `MemberAuthGuard` | Body: `initiatePassBookingSchema` | `201` `{ success, message, data }` |
| 8 | `POST /verify-pass-booking` | `nest-pass-booking.controller.ts:58` | `nest-pass-booking.service.ts` | `MemberAuthGuard` | Body: `verifyPassBookingSchema` | `200` `{ success, message, data }` |
| 9 | `GET /userpassbookinglist` | `userpassbookinglist.controller.ts:10` | `userpassbookinglist.service.ts:20` | **None** | Query: `userId`, `fromDate?`, `toDate?`, `duration?`, `page?`, `limit?` | `200` `{ success, message, pagination, data }` |
| 10 | `GET /userpassbookingdetails` | `userpassbookingdetails.controller.ts:10` | `userpassbookingdetails.service.ts:30` | **None** | Query: `tableId` (UUID) | `200` `{ success, message, passBooking, bookings }` |
| 11 | `POST /reschedule` | `reschedule.controller.ts:9` | `reschedule.service.ts:99` | **None** *(`// add your auth guard here`)* | Body: `RescheduleDto` (`booking_id`, `society_id`, `reschedule_at`, `expert_id?`, `locality?`) | `200` `{ success: true, data }` |
| 12 | `GET /expertjoblist` | `expert-joblist.controller.ts:17` | `expert-joblist.service.ts:19` | **None** | Query: `expertId`, `status`, `page?`, `limit?` | `200` `{ success, message, pagination, data }` |
| 13 | `GET /expertcompletedjoblist` | `expert-joblist.controller.ts:22` | `expert-joblist.service.ts:19` | **None** | Query: `expertId`, `page?`, `limit?` | `200` `{ success, message, pagination, data }` |
| 14 | `GET /expertjoblistdetails` | `expertjoblistdetails.controller.ts:10` | `expertjoblistdetails.service.ts:33` | **None** | Query: `tableId` (UUID) | `200` `{ success, message, data }` (no `otp`) |
| 15 | `POST /bookings/:id/start-travel` | `nest-expert-start-travel.controller.ts:10` | `nest-expert-start-travel.service.ts:28` | `ExpertAuthGuard` | Body: `{ lat, lng }` | `200` `{ bookingId, status: "ON_THE_WAY" }` |
| 16 | `POST /bookings/:id/location` | `expert-location.controller.ts:15` | `expert-location.service.ts:46` | `ExpertAuthGuard` | Body: `SendLocationDto` (`points[]`) | `200` `{ accepted, status: "ON_THE_WAY" }` |
| 17 | `POST /bookings/:id/arrived` | `arrived.controller.ts:15` | `arrived.service.ts:15` | `ExpertAuthGuard` | Body: `ArrivedDto` (`{ lat, lng }`) | `200` `{ bookingId, status: "ARRIVED" }` |
| 18 | `POST /bookings/:id/visit-selfie` | `visit-selfie.controller.ts:16` | `visit-selfie.service.ts:23` | `ExpertAuthGuard` | Multipart field `selfie` (JPEG/PNG ≤ 5 MB) | `200` `{ selfieUrl }` |
| 19 | `POST /bookings/:id/start-service` | `start-service.controller.ts:15` | `start-service.service.ts:37` | `ThrottlerGuard` (5/min) + `ExpertAuthGuard` | Body: `StartServiceDto` (`{ otp }`) | `200` `{ bookingId, status: "ONGOING" }` |
| 20 | `POST /bookings/:id/complete` | `complete.controller.ts:12` | `complete.service.ts:9` | `ExpertAuthGuard` | None | `200` `{ bookingId, status: "COMPLETED" }` |
| 21 | `GET /bookings/:id/tracking` | `customer-tracking.controller.ts:9` | `customer-tracking.service.ts:27` | `MemberAuthGuard` | Path: `:id` | `200` `{ status, destination, expert, location, route }` |
| 22 | `POST /tips/initiate-tips-booking` | `tips.controller.ts:41` | `tips.service.ts` | `MemberAuthGuard` | Body: `tipsInitiateBookingSchema` | `200` tip Razorpay order payload |
| 23 | `POST /tips/verify-tips-payment` | `tips.controller.ts:56` | `tips.service.ts` | `MemberAuthGuard` | Body: `tipsVerifyPaymentSchema` | `200` verified tip + `expert_earnings` credit |
| 24 | `POST /api/wallet-payment/initiate_wallet_payment` | `wallet-payment.controller.ts:37` | `wallet-payment.service.ts` | **None** | Body: `initiateWalletPaymentSchema` | `200`/`201` credit order or instant debit |
| 25 | `POST /api/wallet-payment/verify_wallet_payment` | `wallet-payment.controller.ts:53` | `wallet-payment.service.ts` | **None** | Body: `verifyWalletPaymentSchema` | `200` verified wallet credit |
| 26 | `GET /checkuserwallet` | `checkuserwallet.controller.ts:16` | `checkuserwallet.service.ts` | **None** | Query: `user_id` | `200` wallet balance check |
| 27 | **Cancel Booking API** | `NOT FOUND` | `NOT FOUND` | — | — | Only internal helper `updateBookingStatus()` exists |
| 28 | **Refund API** | `NOT FOUND` | `NOT FOUND` | — | — | — |
| 29 | **Available Experts API (Admin)** | `NOT FOUND` | `NOT FOUND` | — | — | — |
| 30 | **Manual Expert Assign API (Admin)** | `NOT FOUND` | `NOT FOUND` | — | — | — |

---

## 3. Full Code of Important Controllers, Services & DTOs

### `src/modules/bookings/bookings.controller.ts`
```ts
@Controller('nest-bookings')
@UseGuards(MemberAuthGuard)
export class BookingsController {
    constructor(
        @Inject(BookingsService) private readonly bookingsService: BookingsService,
    ) { }

    private getUserId(req: AuthedRequest): string {
        const id = req.memberUserId ?? req.user?.sub;
        if (!id) {
            throw new UnauthorizedException({
                success: false,
                message: 'Unauthorized',
                errors: [],
            });
        }
        return id;
    }

    private resolveUserId(req: AuthedRequest, suppliedUserId?: string): string {
        const tokenUserId = this.getUserId(req);
        if (suppliedUserId !== undefined && suppliedUserId !== tokenUserId) {
            throw new ForbiddenException({
                success: false,
                message: 'You can only access your own bookings',
                errors: [],
            });
        }
        return tokenUserId;
    }

    @Get()
    async getMyBookings(
        @Req() req: AuthedRequest,
        @Query(new ZodValidationPipe(getBookingsQuerySchema))
        query: GetBookingsQueryDto,
    ) {
        const data = await this.bookingsService.getMyBookings(
            this.resolveUserId(req, query.user_id),
            query,
        );
        return { success: true, message: 'Bookings retrieved successfully', data };
    }
}
```

### `src/modules/bookings/bookings.service.ts`
```ts
@Injectable()
export class BookingsService {
    constructor(@Inject(PrismaService) private readonly prisma: PrismaService) { }

    async getMyBookings(
        userId: string,
        query: GetBookingsQueryDto,
    ): Promise<BookingsListResponse> {
        const { page, limit } = query;
        const offset = (page - 1) * limit;

        const conds: Prisma.Sql[] = [Prisma.sql`user_id = ${userId}`];
        if (query.booking_date) {
            conds.push(Prisma.sql`booking_date = ${query.booking_date}::date`);
        }
        if (query.status_label) {
            conds.push(Prisma.sql`LOWER(status_label) = LOWER(${query.status_label})`);
        }
        const where = Prisma.join(conds, ' AND ');

        const [rows, countRows] = await Promise.all([
            this.prisma.$queryRaw<BookingListRow[]>(Prisma.sql`
                SELECT
                    booking_date::text AS booking_date,
                    booking_time::text AS booking_time,
                    booking_type,
                    duration::text     AS duration,
                    status_label,
                    booking_id::text   AS table_id
                FROM nest_bookings
                WHERE ${where}
                ORDER BY created_at DESC, booking_id DESC
                LIMIT ${limit} OFFSET ${offset}
            `),
            this.prisma.$queryRaw<{ total: number }[]>(Prisma.sql`
                SELECT COUNT(*)::int AS total FROM nest_bookings WHERE ${where}
            `),
        ]);

        const totalRecords = countRows[0]?.total ?? 0;
        return {
            bookings: rows,
            pagination: {
                currentPage: page,
                limit,
                totalRecords,
                totalPages: totalRecords === 0 ? 0 : Math.ceil(totalRecords / limit),
            },
        };
    }
}
```

### `src/modules/bookings/dto/bookings.dto.ts`
```ts
export const getBookingsQuerySchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    booking_date: z.iso.date().optional(),
    status_label: z.string().trim().min(1).max(50).optional(),
    user_id: z.string().trim().min(1).max(100).optional(),
});
```

### `src/modules/nest-booking/nest-booking.controller.ts`
```ts
@Controller()
export class NestBookingController {
  constructor(
    @Inject(NestBookingService) private readonly service: NestBookingService,
  ) { }

  @Get('nest-booking/availability')
  async getAvailability(
    @Query(new ZodValidationPipe(nestAvailabilityQuerySchema))
    query: NestAvailabilityQuery,
  ) {
    const data = await this.service.getAvailability(query);
    return { success: true, data };
  }

  @UseGuards(MemberAuthGuard)
  @Post(['initiatebooking', 'nest-booking/initiatebooking'])
  @HttpCode(HttpStatus.CREATED)
  async initiateBooking(
    @Body(new ZodValidationPipe(initiateBookingSchema))
    body: InitiateBookingDto,
    @Req() req: AuthenticatedMemberRequest,
  ) {
    const data = await this.service.initiateBooking(req.memberUserId!, body);
    return {
      success: true,
      message: 'Booking initiated successfully',
      data,
    };
  }

  @UseGuards(MemberAuthGuard)
  @Post(['verifypayment', 'nest-booking/verifypayment'])
  @HttpCode(HttpStatus.OK)
  async verifyPayment(
    @Body(new ZodValidationPipe(verifyPaymentSchema))
    body: VerifyPaymentDto,
    @Req() req: AuthenticatedMemberRequest,
  ) {
    const data = await this.service.verifyPayment(req.memberUserId!, body);
    const message =
      data.status_label.toLowerCase() === 'assigned'
        ? 'Payment verified and expert assigned successfully'
        : 'Payment verified successfully. Expert assignment is pending.';
    return { success: true, message, data };
  }

  @Post(['razorpay/webhook', 'webhook/razorpay'])
  @HttpCode(HttpStatus.OK)
  async handleRazorpayWebhook(@Req() req: Request) {
    const rawSig = req.headers['x-razorpay-signature'];
    const signature = Array.isArray(rawSig) ? rawSig[0] : (rawSig ?? '');
    const rawEventId = req.headers['x-razorpay-event-id'];
    const eventId = Array.isArray(rawEventId) ? rawEventId[0] : rawEventId;

    let rawBody: Buffer;
    if (Buffer.isBuffer(req.body)) {
      rawBody = req.body;
    } else if (typeof req.body === 'string') {
      rawBody = Buffer.from(req.body, 'utf8');
    } else {
      throw new BadRequestException({
        success: false,
        message: 'Raw request body is required for webhook verification',
        errors: [],
      });
    }

    return this.service.handleRazorpayWebhook(rawBody, signature, eventId);
  }
}
```

### `src/modules/nest-booking/nest-booking.types.ts` (status mapping excerpt, lines 4–54)
```ts
export const BOOKING_STATUS = {
  PENDING_PAYMENT: 'pending payment',
  BOOKED: 'booked',
  ASSIGNED: 'assigned',
  ONGOING: 'ongoing',
  RESCHEDULE: 'reschedule',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  PENDING: 'pending',
  CONFIRMED: 'confirmed',
  FAILED: 'failed',
} as const;

export const BOOKING_STATUS_BOOLEAN_MAP = {
  ongoing: true,
  reschedule: true,
  assigned: true,
  booked: true,
  'on the way': true,
  arrived: true,
  cancelled: false,
  'pending payment': false,
  completed: false,
} as const satisfies Record<string, boolean>;
```

### `src/modules/nest-expert-reschedule/reschedule.controller.ts` & `reschedule.dto.ts`
```ts
@Controller("reschedule") // add your auth guard here
export class RescheduleController {
    constructor(private readonly service: RescheduleService) { }

    @Post()
    @HttpCode(200)
    @UsePipes(new ValidationPipe({ whitelist: true, transform: true }))
    async reschedule(@Body() dto: RescheduleDto) {
        const data = await this.service.reschedule({
            bookingId: dto.booking_id,
            expertId: dto.expert_id,
            societyId: BigInt(dto.society_id),
            locality: dto.locality,
            start: new Date(dto.reschedule_at),
        });
        return { success: true, data };
    }
}

export class RescheduleDto {
    @IsUUID()
    booking_id!: string;

    @IsOptional()
    @IsString()
    expert_id?: string;

    @Transform(({ value }) => String(value))
    @Matches(/^\d+$/, { message: "society_id must be a number" })
    society_id!: string;

    @IsOptional()
    @IsString()
    locality?: string;

    @IsNotEmpty()
    @IsISO8601()
    @Matches(/(Z|[+-]\d{2}:\d{2})$/, { message: "reschedule_at must include a timezone, like +05:30" })
    reschedule_at!: string;
}
```

### `src/common/utils/booking-status.ts`
```ts
export const bookingIdPipe = new ParseUUIDPipe({
    exceptionFactory: () => new NotFoundException('Booking not found'),
});

export async function changeBookingStatus(
    prisma: PrismaService,
    bookingId: string,
    expertId: string,
    from: LifecycleBookingStatus,
    to: LifecycleBookingStatus,
    times: { arrived_at?: Date; started_time?: Date; completed_time?: Date },
    updatedBy: string,
): Promise<boolean> {
    const find = () =>
        prisma.nest_bookings.findUnique({
            where: { booking_id: bookingId },
            select: { expert_id: true, status_label: true },
        });

    const booking = await find();
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.expert_id !== expertId) {
        throw new ForbiddenException('This booking is not assigned to you');
    }

    const current = (booking.status_label ?? '').trim().toLowerCase();
    if (current === to) return false;
    if (current !== from) {
        throw new ConflictException(`Booking must be "${from}" for this action`);
    }

    const result = await prisma.nest_bookings.updateMany({
        where: {
            booking_id: bookingId,
            expert_id: expertId,
            status_label: booking.status_label,
        },
        data: {
            status: BOOKING_STATUS_BOOLEAN_MAP[to],
            status_label: to,
            updated_at: new Date(),
            updated_by: updatedBy,
            ...times,
        },
    });
    if (result.count === 1) return true;

    if (((await find())?.status_label ?? '').trim().toLowerCase() === to) return false;
    throw new ConflictException('Booking changed. Please try again');
}
```

### Full Source References for Large Services
- `src/modules/nest-booking/nest-booking.service.ts` (3,169 lines — key methods: `getAvailability` line 271, `initiateBooking` ~line 850–1470, `verifyPayment` line 1474, `handleRazorpayWebhook` line 1645, `confirmPaymentAndAssignExpert` line 1980, `updateBookingStatus` line 2332, `rescheduleBooking` line 2436, `assignExpertAtomicallyTx` line 2681, `hasSlotCapacity` line 3090, `computeSlots` line 3115, `isExpertFree` line 3130).
- `src/modules/nestbooking-details/nestbooking-details.mapper.ts` (230 lines — canonical 54-field SQL projection and defaults).
- `src/modules/nest-expert-reschedule/reschedule.service.ts` (290 lines) & `reschedule.availability.ts` (62 lines).
- `src/modules/wallet-payment/wallet-payment.service.ts` & `src/modules/tips/tips.service.ts`.

---

## 4. Login Guards, Roles & Area Access Checks

- **`MemberAuthGuard`** (`src/common/guards/member-auth.guard.ts:23-85`): Validates `Authorization: Bearer <jwt>` via `AuthService.verifyAccessToken()`, sets `req.memberUserId = payload.sub`, rejects with `403` if `body.user_id` differs from the token subject.
- **`ExpertAuthGuard`** (`src/common/guards/expert-auth.guard.ts:31-126`): Validates Bearer JWT, then queries `user_masters` requiring `isNestExpert === true`, `status === true`, and non-empty `expertId`. Sets `req.expert = { userId, expertId, email, name }`.
- **`AdminAuthGuard`** (`src/common/guards/admin-auth.guard.ts:65-208`): Accepts either (1) Bearer JWT with non-`'member'` role claim, or `'member'` token where `user_masters.isHaatzaEmployee === true && status === true`, OR (2) `x-admin-key` matching `ADMIN_API_KEY` (timing-safe comparison; controlled by `ADMIN_KEY_ENABLED`).
- **`role_masters` / `user_role` tables:** `NOT FOUND` in active booking guard logic (no code in `src/` reads `role_masters` or `user_role`).
- **Area access check (admin/employee scoped to specific areas/localities):** `NOT FOUND` anywhere in `src/` (`areaAccess`, `allowedAreas`, `assignedAreas` do not exist). Only `society_id` / `locality` matching is performed on bookings and reschedules.

---

## 5. Response Format, Error Handling & Timezone Handling

- **Response format:** No global response wrapper interceptor exists (`useGlobalInterceptors` / `APP_INTERCEPTOR`: `NOT FOUND`).
  - Older/core modules (`nest-booking`, `bookings`, `nestbooking-details`, `nest-pass-booking`, `reschedule`, `wallet-payment`, `tips`) return `{ success: true, message: "...", data: ... }`.
  - Newer tracking modules (`start-travel`, `location`, `arrived`, `visit-selfie`, `start-service`, `complete`, `customer-tracking`, `expert-device`) return direct objects (e.g., `{ bookingId, status: "ON_THE_WAY" }`, `{ selfieUrl }`).
- **Error handling:** Global `HttpExceptionFilter` (`src/common/filters/http-exception.filter.ts:21-126`) formats all errors as `{ "success": false, "message": "...", "errors": [...] }` and preserves CORS headers.
- **Validation pipes:**
  - `ZodValidationPipe` (`src/common/pipes/zod-validation.pipe.ts:10-28`) returns `400` with formatted field errors.
  - Newer modules (`arrived`, `start-service`, `expert-location`, `reschedule`) use NestJS `ValidationPipe` with `class-validator` (`errorHttpStatusCode: 422` on tracking endpoints).
- **Timezone handling:**
  - Business timezone is **`Asia/Kolkata` (IST, `+05:30`)** — `IST_OFFSET_MS = 330 * 60 * 1000` (`nest-booking.service.ts:39`, `reschedule.service.ts:19`).
  - PostgreSQL `@db.Time` values arrive as `1970-01-01THH:MM:SS.000Z` and are parsed via `.getUTCHours()` / `.getUTCMinutes()` (`reschedule.availability.ts:12`) or `.toISOString().slice(11, 16)` (`getsocietydetails.service.ts:5`).
  - `started_time` / `requested_at` are built as `${date}T${time}+05:30` (`nest-booking.service.ts:1092,2503`).
  - Push notification formatting in `nest-booking.service.ts:272-298` uses pure string parsing (`DD MMM YYYY at HH:mm`) with zero `Date` conversion to prevent timezone shifting.
  - `userpassbookinglist.service.ts:33-34` compares dates using `(created_at AT TIME ZONE 'Asia/Kolkata')::date`.

---

## 6. Current Behaviour of Each Booking Workflow

1. **Create Booking (`initiateBooking`):**
   - Validates user, society, address, duration, pricing, coupon, pass, and slot capacity under `pg_advisory_xact_lock(hashtextextended('society_slot|<societyId>|<date>', 0))` (`nest-booking.service.ts:1103`).
   - Generates a 4-digit OTP (`generateFourDigitOtp()`, line 1097) and inserts into `nest_bookings` with `status_label = 'pending payment'`, `started_time = NULL`, `otp_verification = false` (lines 1169–1260).
   - Normal bookings reuse an unpaid pending booking from the last 15 minutes (`line 1218`); pass bookings always create a new row (`line 1187`).
   - If payable amount > 0: creates Razorpay order (no expert push notification yet).
   - If payable amount === 0 (non-pass): calls `confirmPaymentAndAssignExpert()`.
2. **Auto / Manual Expert Assignment:**
   - **Auto assign:** `assignExpertAtomicallyTx()` (`nest-booking.service.ts:2681-2874`) locks candidate `expert_society_master` rows `ORDER BY expert_id ASC FOR UPDATE`, excludes leave/lunch/overlapping bookings (+ 5-min buffer), then picks: (1) preferred expert if free, (2) online first *(always `false` currently)*, (3) fewest blocking bookings on that day, (4) lowest `expert_id` ASC.
   - **Manual admin assign:** `NOT FOUND`.
   - **Post-commit notification:** `confirmPaymentAndAssignExpert()` and the pass-booking branch fire non-blocking `NEW_BOOKING_ASSIGNED` push via `NotificationsService` strictly after DB commit (`nest-booking.service.ts:2315-2322,1468-1474`).
3. **Status Changes:**
   - Expert lifecycle (`start-travel` → `location` → `arrived` → `visit-selfie` → `start-service` → `complete`): strictly enforced via `nest-expert-start-travel.service.ts` and `src/common/utils/booking-status.ts`.
   - `start-service` verifies 4-digit OTP with timing-safe compare, rate limit 5/min, and 15-min Redis lock after 5 wrong tries (`start-service.service.ts:17-18,79-96`).
   - `complete` sets `status = false`, `status_label = 'completed'`, `completed_time`, `updated_at`, `updated_by` (does **not** update `job_completed_by`, `total_jobs`, or base `expert_earnings`).
   - Generic helper `NestBookingService.updateBookingStatus()` (`nest-booking.service.ts:2332`) exists with **no controller wired to it**.
4. **Pass Visit Use & Restore:**
   - **Deduct (use):** Executed inside `initiateBooking()` for pass bookings (`nest-booking.service.ts:1316-1325`) and inside `confirmPaymentAndAssignExpert()` for unpaid pass rows (`lines 2145-2165`): decrements `remaining_visits` (if non-null) and increments `completed_visits`, setting `pass_updated = true`.
   - **Restore:** Only inside internal `NestBookingService.updateBookingStatus()` (`nest-booking.service.ts:2370-2403`) when transitioning to `'cancelled'` and `pass_updated === true` (increments `remaining_visits`, decrements `completed_visits`, sets `pass_updated = false`). **Not reachable via HTTP** because no cancel API exists.
5. **Reschedule (TWO separate implementations exist!):**
   - `POST /reschedule` (`src/modules/nest-expert-reschedule/reschedule.service.ts:99-290`): **no auth guard**; allows `["booked", "assigned", "rescheduled", "schedule", "reschedule", "confirmed"]`; sets `status_label = 'rescheduled'`; reassigns expert if unavailable; sends FCM pushes (`BOOKING_RESCHEDULED` or `BOOKING_REASSIGNED` + `NEW_BOOKING_ASSIGNED`).
   - Internal `NestBookingService.rescheduleBooking()` (`nest-booking.service.ts:2436-2672`): **not wired to any controller**; sets `status_label = 'reschedule'`; checks `SEARCH_DAYS`, `MIN_LEAD_MIN`, lunch breaks, leaves, overlaps, and 5-min buffer.
6. **Cancel Booking:**
   - **HTTP API:** `NOT FOUND`.
   - **Internal helper only:** `NestBookingService.updateBookingStatus(id, 'cancelled', actor)` (`nest-booking.service.ts:2332-2425`) sets `status = false`, `status_label = 'cancelled'`, and restores pass visit if applicable. Does **not** stop live Redis tracking, send notifications, or guard against cancelling `'ongoing'` / `'completed'` bookings.
7. **Refund:**
   - **Refund execution / Razorpay refund call / HTTP API:** `NOT FOUND`. Only boolean columns `refund_status` and `refund_initiated` are read in `nestbooking-details.mapper.ts:102-103`.

---

## 7. Every Place SLA, Buffer Time or Expert Availability Is Calculated

| Location | Constant / Rule | Purpose |
| --- | --- | --- |
| `src/modules/nest-booking/nest-booking.service.ts:40` | `SLOT_STEP_MIN = 15` | 15-minute slot grid step |
| `src/modules/nest-booking/nest-booking.service.ts:42` | `BUFFER_MIN = 5` | 5-minute expert rest buffer after every booking |
| `src/modules/nest-booking/nest-booking.service.ts:43-44` | `MAX_DATES = 2`, `SEARCH_DAYS = 3` | Customer booking date window |
| `src/modules/nest-booking/nest-booking.service.ts:45-48` | `MIN_LEAD_MIN` (env `NEST_MIN_LEAD_MINUTES`, default `15`) | Earliest lead time before a slot can be booked today |
| `src/modules/nest-booking/nest-booking.service.ts:54-69` | `BLOCKING_STATUSES`, `NON_BUFFER_STATUSES`, `UNASSIGNED_DEMAND_STATUSES` | Defines which bookings occupy expert/society slots |
| `src/modules/nest-booking/nest-booking.service.ts:2760-2820` | `assignExpertAtomicallyTx()` | Shifts, approved leaves, lunch break (`40 min` default if `break_end_time` null), overlapping bookings + `interval '5 minutes'`, daily count |
| `src/modules/nest-booking/nest-booking.service.ts:3090-3169` | `hasSlotCapacity()`, `computeSlots()`, `isExpertFree()` | Slot-level capacity check minus unassigned demand with `BUFFER_MIN` |
| `src/modules/nest-expert-reschedule/reschedule.availability.ts:14-62` | `isExpertFree()` | Active shift, approved leave, overlapping bookings in any society + `interval '5 minutes'` *(note: does **not** check lunch breaks)* |
| `src/modules/nest-expert-reschedule/reschedule.service.ts:156-167` | Unassigned demand query | Paid unassigned bookings + `interval '5 minutes'` buffer |
| `src/modules/nest-dashboard/nest-dashboard.service.ts:11,787` | `BUFFER_MINUTES = 15` | Instant booking closing cut-off (`now <= close - duration - 15`) |
| `src/modules/nest-dashboard/nest-dashboard.service.ts:582-598` | `getSocietyExpertAvailability()` | Counts free experts with no active booking in `('assigned','booked','ongoing','reschedule','rescheduled','on the way','arrived')` |
| `src/category-header/category-header.service.ts:8,330` | `PREP_BUFFER_MIN = 5` | Delivery ETA buffer *(e-commerce, not NEST bookings)* |
| **Explicit Booking SLA policy code** | `NOT FOUND` | *(Only `ticket_SLA_policies` table exists in DB for support tickets, not bookings)* |

---

## 8. Frontend or Old Wix (`haatza.com/_functions`) Code

- **Frontend code in this repository:** `NOT FOUND`
- **Old Wix (`haatza.com/_functions` / `_functions/`) code or references:** `NOT FOUND`

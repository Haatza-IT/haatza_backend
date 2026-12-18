import { Module } from '@nestjs/common';
import { NestBookingController } from './nest-booking.controller';
import { NestBookingService } from './nest-booking.service';

// PrismaModule is @Global(), so no import needed.
@Module({
  controllers: [NestBookingController],
  providers: [NestBookingService],
})
export class NestBookingModule {}

/*
 * ------------------------------------------------------------------
 * 1) src/app.module.ts  ->  add NestBookingModule to `imports`
 *      import { NestBookingModule } from './modules/nest-booking/nest-booking.module';
 *
 * 2) prisma/schema.prisma (docs only - the service uses raw SQL, so
 *    this is just to keep the schema in sync; do NOT migrate/db push)
 *
 *    // inside model SocietyMaster:
 *    shiftStartTime DateTime? @map("shift_start_time") @db.Time(6)
 *    shiftEndTime   DateTime? @map("shift_end_time")   @db.Time(6)
 *
 *    model expert_society_master {
 *      id               BigInt   @id @default(autoincrement())
 *      expert_id        String   @db.VarChar(30)
 *      society_id       BigInt
 *      shift_start_time DateTime @db.Time(6)
 *      shift_end_time   DateTime @db.Time(6)
 *      is_active        Boolean  @default(true)
 *      created_at       DateTime @default(now()) @db.Timestamptz(6)
 *      updated_at       DateTime @default(now()) @db.Timestamptz(6)
 *
 *      @@index([society_id, is_active])
 *    }
 *    then: npx prisma generate --config prisma7.config.ts
 *
 * 3) Recommended indexes (run directly in PostgreSQL)
 *
 *    CREATE INDEX IF NOT EXISTS idx_esm_society_active
 *      ON expert_society_master (society_id, is_active);
 *    CREATE INDEX IF NOT EXISTS idx_nest_bookings_expert_started
 *      ON nest_bookings (expert_id, started_time);
 *    CREATE INDEX IF NOT EXISTS idx_expertleave_expert_date
 *      ON expertleave_request (expert_id, leave_date) WHERE status = true;
 *    CREATE INDEX IF NOT EXISTS idx_nestpass_booking_customer
 *      ON nestpass_booking (customer_id, status);
 * ------------------------------------------------------------------
 */
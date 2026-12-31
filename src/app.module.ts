import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule, ThrottlerGuard, seconds } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';   // <- add this line
import { PrismaModule } from './database/prisma.module';
import { MembersModule } from './modules/members/members.module';
import { SellersModule } from './modules/sellers/sellers.module';
import { EmployeesModule } from './modules/employees/employees.module';
import { NestExpertsModule } from './modules/nest-experts/nest-experts.module';
import { AuthModule } from './modules/auth/auth.module';
import { ProductsModule } from './modules/products/products.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { MemberAuthModule } from './modules/member-auth/member-auth.module';
import { HealthModule } from './modules/health/health.module';
import { NestAreasModule } from './modules/nest-areas/nest-areas.module';
import { CategoryHeaderModule } from './category-header/category-header.module';
import { AppBarCategoriesModule } from './modules/app-bar-categories/app-bar-categories.module';
import { DarkhousesModule } from './modules/darkhouses/darkhouses.module';
import { WidgetMasterModule } from './modules/widget-master/widget-master.module';
import { DeliveryModule } from './modules/delivery/delivery.module';
import { SocietyModule } from './modules/society/society.module';
import { UserAddressModule } from './modules/user-address/user-address.module';
import { NestDashboardModule } from './modules/nest-dashboard/nest-dashboard.module';
import { NestBookingModule } from './modules/nest-booking/nest-booking.module';
import { NestExpertLoginModule } from './modules/nest-expert-login/nest-expert-login.module';
import { RazorpayModule } from './modules/razorpay/razorpay.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { NestBookingDetailsModule } from './modules/nestbooking-details/nestbooking-details.module';
import { NestPassBookingModule } from './modules/nest-pass-booking/nest-pass-booking.module';
import { RegisterHaatzaSellerModule } from './modules/haatzasellerauth/registerhaatzaseller/registerhaatzaseller.module';
import { CheckHaatzaSellerModule } from './modules/haatzasellerauth/checkhaatzaseller/checkhaatzaseller.module';
import { VerifyHaatzaSellerModule } from './modules/haatzasellerauth/verifyhaatzaseller/verifyhaatzaseller.module';
import { SellerLoginModule } from './modules/haatzasellerauth/sellerlogin/sellerlogin.module';
import { ExpertReviewModule } from './modules/expert-review/expert-review.module';
import { UserNestBookingReviewModule } from './modules/user-nest-booking-review/user-nest-booking-review.module';
import { ExpertJobListModule } from './modules/expert-joblist/expert-joblist.module';
import { UserPassBookingListModule } from './modules/userpassbookinglist/userpassbookinglist.module';
import { UserPassBookingDetailsModule } from './modules/userpassbookingdetails/userpassbookingdetails.module';
import { ExpertJobListDetailsModule } from './modules/expertjoblistdetails/expertjoblistdetails.module';
import { SellerDashboardModule } from './modules/sellerdashboard/sellerdashboard.module';
import { RescheduleModule } from './modules/nest-expert-reschedule/reschedule.module';
import { TipsModule } from './modules/tips/tips.module';
import { WalletPaymentModule } from './modules/wallet-payment/wallet-payment.module';
import { CheckUserWalletModule } from './modules/checkuserwallet/checkuserwallet.module';
import { NotificationJobsModule } from './modules/notification-jobs/notification-jobs.module';
import { NestExpertStartTravelModule } from './modules/nest-expert-start-travel/nest-expert-start-travel.module';
import { RedisModule } from './common/redis/redis.module';
import { ExpertLocationModule } from './modules/expert-location/expert-location.module';
import { ArrivedModule } from './modules/arrived/arrived.module';
import { StartServiceModule } from './modules/start-service/start-service.module';
import { CompleteModule } from './modules/complete/complete.module';
import { CustomerDevicesModule } from './modules/customer-devices/customer-devices.module';
import { ExpertDeviceModule } from './modules/expert-device/expert-device.module';
import { VisitSelfieModule } from './modules/visit-selfie/visit-selfie.module';
import { CustomerTrackingModule } from './modules/customer-tracking/customer-tracking.module';
import { TrackingSocketModule } from './modules/tracking-socket/tracking-socket.module';
import { GetSocietiesModule } from './modules/getsocieties/getsocieties.module';
import { GetSocietyDetailsModule } from './modules/getsocietydetails/getsocietydetails.module';
import { CreateSocietyModule } from './modules/createsociety/createsociety.module';
import { UpdateSocietyModule } from './modules/updatesociety/updatesociety.module';
import { UpdateSocietyStatusModule } from './modules/updatesocietystatus/updatesocietystatus.module';
import { UpdateSocietyBookingStatusModule } from './modules/updatesocietybookingstatus/updatesocietybookingstatus.module';
import { GetBookingsModule } from './modules/getbookings/getbookings.module';
import { GetBookingDetailsModule } from './modules/getbookingdetails/getbookingdetails.module';
import { GetAvailableExpertsModule } from './modules/getavailableexperts/getavailableexperts.module';
import { AssignExpertModule } from './modules/assignexpert/assignexpert.module';
import { CancelBookingModule } from './modules/cancelbooking/cancelbooking.module';
import { InvoiceModule } from './modules/invoice/invoice.module';
import { ExtendBookingModule } from './modules/extend-booking/extend-booking.module';
import { ExpertDutySwapModule } from './modules/expert-duty-swap/expert-duty-swap.module';
import { ExpertDashboardModule } from './modules/expert-dashboard/expert-dashboard.module';
import { ExpertAttendanceModule } from './modules/expert-attendance/expert-attendance.module';
import { ExpertBreakModule } from './modules/expert-break/expert-break.module';
import { ExpertLeaveRequestModule } from './modules/expertleave-request/expertleave-request.module';
import { ExpertEarningsModule } from './modules/expert-earnings/expert-earnings.module';
import { AppVersionModule } from './modules/app-version/app-version.module';
import { GetAllPassUsageModule } from './modules/getallpassusage/getallpassusage.module';
import { UploadMediaModule } from './modules/uploadmedia/uploadmedia.module';
import { GetAllPassesModule } from './modules/getallpasses/getallpasses.module';
import { CheckinCheckoutSelfieModule } from './modules/checkin-checkout-selfie/checkin-checkout-selfie.module';
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    // Rate Limiting: In-memory throttler protecting endpoints against brute-force and spamming
    // Default limit: 60 requests per minute per IP for general endpoints
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: seconds(60),
        limit: 60,
      },
    ]),
    PrismaModule,
    AuthModule,
    MembersModule,
    SellersModule,
    EmployeesModule,
    NestExpertsModule,
    ProductsModule,
    DashboardModule,
    MemberAuthModule,
    HealthModule,
    NestAreasModule,
    CategoryHeaderModule,
    AppBarCategoriesModule,
    DarkhousesModule,
    WidgetMasterModule,
    DeliveryModule,
    SocietyModule,
    UserAddressModule,
    NestDashboardModule,
    NestBookingModule,
    NestExpertLoginModule,
    RazorpayModule,
    BookingsModule,
    NestBookingDetailsModule,
    NestPassBookingModule,
    RegisterHaatzaSellerModule,
    CheckHaatzaSellerModule,
    VerifyHaatzaSellerModule,
    SellerLoginModule,
    ExpertReviewModule,
    UserNestBookingReviewModule,
    ExpertJobListModule,
    UserPassBookingListModule,
    UserPassBookingDetailsModule,
    ExpertJobListDetailsModule,
    SellerDashboardModule,
    RescheduleModule,
    TipsModule,
    WalletPaymentModule,
    CheckUserWalletModule,
    NotificationJobsModule,
    NestExpertStartTravelModule,
    RedisModule,
    ExpertLocationModule,
    ArrivedModule,
    StartServiceModule,
    CompleteModule,
    CustomerDevicesModule,
    ExpertDeviceModule,
    VisitSelfieModule,
    CustomerTrackingModule,
    TrackingSocketModule,
    GetSocietiesModule,
    GetSocietyDetailsModule,
    CreateSocietyModule,
    UpdateSocietyModule,
    UpdateSocietyStatusModule,
    UpdateSocietyBookingStatusModule,
    GetBookingsModule,
    GetBookingDetailsModule,
    GetAvailableExpertsModule,
    AssignExpertModule,
    CancelBookingModule,
    InvoiceModule,
    ExtendBookingModule,
    ExpertDutySwapModule,
    ExpertDashboardModule,
    ExpertAttendanceModule,
    ExpertBreakModule,
    ExpertLeaveRequestModule,
    ExpertEarningsModule,
    AppVersionModule,
    GetAllPassUsageModule,
    UploadMediaModule,
    GetAllPassesModule,
    CheckinCheckoutSelfieModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule { }

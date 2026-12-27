export interface NestBookingDetails {
    // A. Booking Information
    status_label: string;
    accept_extended: boolean;
    booking_id: string;
    requested_at: string;
    started_time: string;
    completed_time: string;
    duration: string;
    booking_type: string;
    booking_date: string;
    booking_time: string;
    confirmed_at: string;
    reschedule: boolean;
    rescheduled_at: string;

    // B. Customer Information
    user_address: string;
    username: string;
    user_phone_number: string;
    user_email_id: string;
    'flat_no/floor_no': string;
    'building/tower_name': string;

    // C. Expert Information
    expert_id: string;
    expert_name: string;
    expert_photo: string;
    rating: number;
    review: string;
    /** user_masters.average_rating of the assigned expert, 0 when no expert */
    average_rating: number;
    /** user_masters.total_jobs of the assigned expert, 0 when no expert */
    total_jobs: number;

    // D. Society Information
    society_id: number;
    society_name: string;

    // E. Payment Information
    total_amount: number;
    payment_status: boolean;
    payment_method: string;
    payment_id: string;
    extended_payment_id: string;
    refund_status: boolean;
    refund_initiated: boolean;

    // F. Pricing Information
    mrp: number;
    selling_price: number;
    expert_mobility_fee: number;
    tips: number;
    extended_amount: number;
    extended_duration: string;
    coupon_code: string;

    // G. NEST Pass Information
    pass_id: string;
    is_pass_booking: boolean;
    nest_pass_booking_id: string;

    // H. Wallet and Tax Information
    wallet_debited: boolean;
    confirmation_done: boolean;
    is_wallet_used: boolean;
    cgst: number;
    sgst: number;
    igst: number;

    // I. OTP and Extended Details
    /** nest_bookings.otp, "" when not set */
    otp: string;
    /** nest_duration "extend*" columns for this booking's locality + duration as a JSON object, {} when none */
    extended_details: unknown;

    // J. Contact
    /** Fixed contact number, not stored in the database */
    call: string;
}

export interface NestBookingDetailsRow {
    owner_id: string;
    status_label: string;
    accept_extended: boolean;
    booking_id: string;
    requested_at: string;
    started_time: string;
    completed_time: string;
    duration: string;
    booking_type: string;
    booking_date: string;
    booking_time: string;
    confirmed_at: string;
    reschedule: boolean;
    rescheduled_at: string;

    user_address: string;
    username: string;
    user_phone_number: string;
    user_email_id: string;
    flat_no_floor_no: string;
    building_tower_name: string;

    expert_id: string;
    expert_name: string;
    expert_photo: string;
    rating: number;
    review: string;
    average_rating: number;
    total_jobs: number;

    society_id: number;
    society_name: string;

    total_amount: number;
    payment_status: boolean;
    payment_method: string;
    payment_id: string;
    extended_payment_id: string;
    refund_status: boolean;
    refund_initiated: boolean;

    mrp: number;
    selling_price: number;
    expert_mobility_fee: number;
    tips: number;
    extended_amount: number;
    extended_duration: string;
    coupon_code: string;

    pass_id: string;
    is_pass_booking: boolean;
    nest_pass_booking_id: string;

    wallet_debited: boolean;
    confirmation_done: boolean;
    is_wallet_used: boolean;
    cgst: number;
    sgst: number;
    igst: number;

    otp: string;
    extended_details: unknown;
    invoice_url: string;
}
export interface BookingListRow {
    booking_date: string | null;
    booking_time: string | null;
    booking_type: string | null;
    duration: string | null;
    status_label: string | null;
    table_id: string;
}

export interface BookingsListResponse {
    bookings: BookingListRow[];
    pagination: {
        currentPage: number;
        limit: number;
        totalRecords: number;
        totalPages: number;
    };
}

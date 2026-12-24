export interface SocietyListItem {
    society_id: string;
    name: string;
    slug: string;
    locality: string;
    city: string;
    state: string;
    pincode: string;
    address_line: string;
    services: string[];
    shift_start_time: string | null;
    shift_end_time: string | null;
    is_active: boolean;
    accept_booking: boolean;
    created_at: Date;
    updated_at: Date;
}

export interface GetSocietiesResponse {
    success: boolean;
    data: SocietyListItem[];
    page: number;
    limit: number;
    total: number;
    totalPages: number;
}
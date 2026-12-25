export interface SocietyListItem {
    society_id: string;
    name: string;
    slug: string;
    locality: string;
    city: string;
    pincode: string;
    accept_booking: boolean;
    is_active: boolean;
}

export interface GetSocietiesResponse {
    success: boolean;
    data: SocietyListItem[];
    page: number;
    limit: number;
    total: number;
    totalPages: number;
}
export interface AuthenticatedExpert {
    userId: string;
    expertId: string;
    email: string;
    name: string;
}

export interface StartTravelResponse {
    bookingId: string;
    status: 'ON_THE_WAY';
}
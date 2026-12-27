import { IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class CreateUserNestBookingReviewDto {
    /** nest_bookings.table_id */
    @IsUUID()
    tableId!: string;

    @IsOptional()
    @IsNumber({ maxDecimalPlaces: 2 })
    @Min(1)
    @Max(5)
    rating?: number;

    @IsOptional()
    @IsString()
    @MaxLength(1000)
    review?: string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(10)
    expertId!: string;
}
import { Transform } from "class-transformer";
import { IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Matches } from "class-validator";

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
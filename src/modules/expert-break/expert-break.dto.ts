import { Type } from 'class-transformer';
import {
    IsISO8601, IsLatitude, IsLongitude, IsNotEmpty, IsString, Matches, MaxLength,
} from 'class-validator';

// A timestamp without Z or an offset would be read in the server's local time
const HAS_TIMEZONE = /(Z|[+-]\d{2}:\d{2})$/;

class BreakBaseDto {
    @IsString() @IsNotEmpty() @MaxLength(30)
    attendance_id!: string;

    @IsString() @IsNotEmpty() @MaxLength(30)
    expert_id!: string;

    @Type(() => Number) @IsLatitude()
    latitude!: number;

    @Type(() => Number) @IsLongitude()
    longitude!: number;

    @IsString() @IsNotEmpty() @MaxLength(100)
    area_name!: string;
}

export class StartBreakDto extends BreakBaseDto {
    @IsISO8601({ strict: true })
    @Matches(HAS_TIMEZONE, { message: 'break_start_time must include a timezone' })
    break_start_time!: string;
}

export class EndBreakDto extends BreakBaseDto {
    @IsISO8601({ strict: true })
    @Matches(HAS_TIMEZONE, { message: 'break_end_time must include a timezone' })
    break_end_time!: string;
}
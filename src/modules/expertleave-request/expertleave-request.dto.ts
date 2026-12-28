import { IsIn, IsISO8601, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

export class CreateExpertLeaveRequestDto {
    @IsString()
    @IsNotEmpty()
    @MaxLength(30)
    expert_id!: string;

    @IsString()
    @IsNotEmpty()
    @MaxLength(150)
    expert_name!: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    area_name?: string;

    @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'leave_date must be YYYY-MM-DD' })
    @IsISO8601({ strict: true })
    leave_date!: string;

    @IsIn(['full_day', 'half_day'], { message: 'type must be full_day or half_day' })
    type!: 'full_day' | 'half_day';

    @IsOptional()
    @Matches(TIME_REGEX, { message: 'start_time must be HH:mm or HH:mm:ss' })
    start_time?: string;

    @IsOptional()
    @Matches(TIME_REGEX, { message: 'end_time must be HH:mm or HH:mm:ss' })
    end_time?: string;

    @IsOptional()
    @IsString()
    reason?: string;

    @IsISO8601({ strict: true })
    @Matches(/T.+(Z|[+-]\d{2}:\d{2})$/, {
        message: 'requested_at must include time and timezone, e.g. 2026-12-28T12:30:00+05:30',
    })
    requested_at!: string;
}

export class GetExpertLeaveRequestDto {
    @IsString()
    @IsNotEmpty()
    @MaxLength(30)
    expert_id!: string;
}
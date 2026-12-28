import { IsISO8601, IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

export class GetExpertEarningsDto {
    @IsString()
    @IsNotEmpty()
    @MaxLength(10)
    expertId!: string;

    @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be in YYYY-MM-DD format' })
    @IsISO8601({ strict: true }, { message: 'date must be a valid calendar date' })
    date!: string;
}
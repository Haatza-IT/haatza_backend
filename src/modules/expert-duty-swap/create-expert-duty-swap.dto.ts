import { IsDateString, IsIn, IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

export class CreateExpertDutySwapDto {
    @IsString() @IsNotEmpty()
    expertId!: string;

    @IsString() @IsNotEmpty()
    fromAreaId!: string;

    @IsString() @IsNotEmpty()
    toAreaId!: string;

    @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dutyDate must be YYYY-MM-DD' })
    @IsDateString({ strict: true })
    dutyDate!: string;

    @IsString() @IsNotEmpty()
    requestedBy!: string;

    @IsIn(['DAY_SWAP', 'BOOKING_SWAP'])
    type!: string;

    @IsOptional() @IsString()
    reason?: string;
}
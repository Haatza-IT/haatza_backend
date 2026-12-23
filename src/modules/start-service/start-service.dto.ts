import { IsString, Matches } from 'class-validator';

export class StartServiceDto {
    @IsString({ message: 'otp must be a string of exactly 4 digits' })
    @Matches(/^\d{4}$/, { message: 'otp must be a string of exactly 4 digits' })
    otp!: string;
}

import { Transform } from 'class-transformer';
import {
    IsEmail,
    IsNotEmpty,
    IsString,
    Matches,
    MaxLength,
    MinLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value;

export class RegisterSellerDto {
    @Transform(trim)
    @IsString({ message: 'name must be a string' })
    @IsNotEmpty({ message: 'name is required' })
    @MaxLength(100, { message: 'name must not exceed 100 characters' })
    name!: string;

    @Transform(({ value }) =>
        typeof value === 'string' ? value.trim().toLowerCase() : value,
    )
    @IsNotEmpty({ message: 'email is required' })
    @IsEmail({}, { message: 'email must be a valid email address' })
    @MaxLength(150, { message: 'email must not exceed 150 characters' })
    email!: string;

    // Indian mobile number: 10 digits starting with 6-9. Adjust if your project uses a different rule.
    @Transform(trim)
    @IsNotEmpty({ message: 'phoneNumber is required' })
    @Matches(/^[6-9]\d{9}$/, {
        message: 'phoneNumber must be a valid 10-digit mobile number',
    })
    phoneNumber!: string;

    @IsString({ message: 'password must be a string' })
    @IsNotEmpty({ message: 'password is required' })
    @MinLength(8, { message: 'password must be at least 8 characters' })
    @MaxLength(64, { message: 'password must not exceed 64 characters' })
    password!: string;
}
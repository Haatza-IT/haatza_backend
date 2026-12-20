import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, Matches, MaxLength } from 'class-validator';

export class CheckSellerDto {
    @Transform(({ value }) =>
        typeof value === 'string' ? value.trim().toLowerCase() : value,
    )
    @IsNotEmpty({ message: 'email is required' })
    @IsEmail({}, { message: 'email must be a valid email address' })
    @MaxLength(150, { message: 'email must not exceed 150 characters' })
    email!: string;

    @Transform(({ value }) =>
        typeof value === 'string' ? value.trim() : value,
    )
    @IsNotEmpty({ message: 'phoneNumber is required' })
    @Matches(/^[6-9]\d{9}$/, {
        message: 'phoneNumber must be a valid 10-digit mobile number',
    })
    phoneNumber!: string;
}
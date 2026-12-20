import { Transform } from 'class-transformer';
import { IsNotEmpty, Matches } from 'class-validator';

export class CheckSellerPhoneDto {
    @Transform(({ value }) =>
        typeof value === 'string' ? value.trim() : value,
    )
    @IsNotEmpty({ message: 'phoneNumber is required' })
    @Matches(/^[6-9]\d{9}$/, {
        message: 'phoneNumber must be a valid 10-digit mobile number',
    })
    phoneNumber!: string;
}
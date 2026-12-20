import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, MaxLength } from 'class-validator';

export class CheckSellerEmailDto {
    @Transform(({ value }) =>
        typeof value === 'string' ? value.trim().toLowerCase() : value,
    )
    @IsNotEmpty({ message: 'email is required' })
    @IsEmail({}, { message: 'email must be a valid email address' })
    @MaxLength(150, { message: 'email must not exceed 150 characters' })
    email!: string;
}
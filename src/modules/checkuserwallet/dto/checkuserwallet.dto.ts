import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString } from 'class-validator';

export class CheckUserWalletDto {
    @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
    @IsString({ message: 'user_id must be a string' })
    @IsNotEmpty({ message: 'user_id is required' })
    user_id!: string;
}
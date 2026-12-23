import { IsLatitude, IsLongitude, IsNumber } from 'class-validator';

export class ArrivedDto {
    @IsNumber() @IsLatitude()
    lat!: number;

    @IsNumber() @IsLongitude()
    lng!: number;
}
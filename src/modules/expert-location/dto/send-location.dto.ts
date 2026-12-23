import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsISO8601,
    IsLatitude,
    IsLongitude,
    IsNumber,
    IsOptional,
    Min,
    ValidateNested,
} from 'class-validator';

export class LocationPointDto {
    @IsNumber()
    @IsLatitude()
    lat!: number;

    @IsNumber()
    @IsLongitude()
    lng!: number;

    @IsOptional()
    @IsNumber()
    heading?: number;

    @IsOptional()
    @IsNumber()
    speed?: number;

    @IsNumber()
    @Min(0)
    accuracy!: number;

    @IsISO8601()
    recordedAt!: string;
}

export class SendLocationDto {
    @IsArray()
    @ArrayMinSize(1)
    @ArrayMaxSize(200)
    @ValidateNested({ each: true })
    @Type(() => LocationPointDto)
    points!: LocationPointDto[];
}
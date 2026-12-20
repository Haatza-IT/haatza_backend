import { IsNotEmpty, IsString } from 'class-validator';

export class GetExpertReviewDto {
    @IsString()
    @IsNotEmpty()
    expertId!: string;
}
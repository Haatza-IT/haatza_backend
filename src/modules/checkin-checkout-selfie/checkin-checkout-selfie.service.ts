import type { } from 'multer';
import {
    BadRequestException, ConflictException, Inject, Injectable, Logger,
    NotFoundException, ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { randomUUID } from 'crypto';
import { imageSize } from 'image-size';
import { PrismaService } from '../../database/prisma.service';

export const MAX_SELFIE_BYTES = 5 * 1024 * 1024;

const MIME_TYPES: Record<string, string> = {
    jpg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
};

@Injectable()
export class CheckinCheckoutSelfieService {
    private readonly logger = new Logger(CheckinCheckoutSelfieService.name);
    private s3?: S3Client;

    constructor(
        @Inject(PrismaService) private readonly prisma: PrismaService,
        @Inject(ConfigService) private readonly config: ConfigService,
    ) { }

    async upload(expertId: string, type?: string, attendanceId?: string, file?: Express.Multer.File) {
        if (type !== 'check-in' && type !== 'check-out') {
            throw new BadRequestException('Type must be check-in or check-out');
        }

        // Eligibility first, so nothing is uploaded for a request that would fail
        if (type === 'check-in') {
            await this.assertCanCheckIn(expertId);
        } else {
            await this.assertCanCheckOut(expertId, attendanceId);
        }

        if (!file) throw new BadRequestException('selfie image is required');
        const ext = this.detectExtension(file.buffer);

        const [day] = await this.prisma.$queryRaw<{ today: string }[]>`
            SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS today`;

        const endpoint = this.config.getOrThrow<string>('AWS_ENDPOINT_URL_S3').replace(/\/+$/, '');
        const bucket = this.config.getOrThrow<string>('NEON_SELFIE_BUCKET');
        const key = `check-in-check-out/${type}/${day.today.replace(/-/g, '/')}/${expertId}_${randomUUID()}.${ext}`;
        const mimeType = MIME_TYPES[ext];

        try {
            await this.client(endpoint).send(
                new PutObjectCommand({ Bucket: bucket, Key: key, Body: file.buffer, ContentType: mimeType }),
            );
        } catch (error) {
            this.logger.error(`Selfie upload failed for ${expertId}: ${(error as Error).name}`);
            throw new ServiceUnavailableException('Could not upload selfie, please retry');
        }

        return {
            success: true,
            message: `${type === 'check-in' ? 'Check-In' : 'Check-Out'} selfie uploaded successfully`,
            data: {
                selfieUrl: `${endpoint}/${bucket}/${key}`,
                key,
                type,
                mimeType,
                size: file.size,
            },
        };
    }

    private async assertCanCheckIn(expertId: string): Promise<void> {
        const existing = await this.prisma.$queryRaw<unknown[]>`
            SELECT 1 FROM expert_attendance
            WHERE expert_id = ${expertId}
              AND attendance_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
            LIMIT 1`;
        if (existing.length) throw new ConflictException('Already checked in today');

        const [expert] = await this.prisma.$queryRaw<{ salary: string | null; shift_hours: number | null }[]>`
            SELECT u.nest_salary::text AS salary, u.shift_hours::int AS shift_hours
            FROM user_masters u
            WHERE u.expert_id = ${expertId} AND u."isNestExpert" AND u.status`;
        if (!expert) throw new NotFoundException('Active expert not found');
        if (!expert.salary || !expert.shift_hours) {
            throw new BadRequestException('Salary or shift not configured');
        }
    }

    private async assertCanCheckOut(expertId: string, attendanceId?: string): Promise<void> {
        if (!attendanceId) throw new BadRequestException('attendance_id is required for check-out');

        const [attendance] = await this.prisma.$queryRaw<{ checked_out: boolean; minutes: number | null }[]>`
            SELECT check_out_time IS NOT NULL AS checked_out,
                   FLOOR(EXTRACT(EPOCH FROM (NOW() - check_in_time)) / 60)::int AS minutes
            FROM expert_attendance
            WHERE attendance_id = ${attendanceId} AND expert_id = ${expertId}`;

        if (!attendance) throw new NotFoundException('Attendance not found');
        if (attendance.checked_out) throw new ConflictException('Already checked out');
        if (attendance.minutes === null) throw new BadRequestException('Check-in time is missing');
        if (attendance.minutes > 24 * 60) {
            throw new BadRequestException('Check-out is more than 24 hours after check-in. Contact admin.');
        }
    }

    // Reads the file's own bytes, not the name or header sent by the app
    private detectExtension(buffer: Buffer): string {
        let type: string | undefined;
        try {
            type = imageSize(buffer).type;
        } catch {
            type = undefined;
        }
        if (!type || !(type in MIME_TYPES)) {
            throw new BadRequestException('Unsupported image format');
        }
        return type;
    }

    private client(endpoint: string): S3Client {
        this.s3 ??= new S3Client({
            endpoint,
            region: this.config.getOrThrow<string>('AWS_REGION'),
            forcePathStyle: true,
            credentials: {
                accessKeyId: this.config.getOrThrow<string>('AWS_ACCESS_KEY_ID'),
                secretAccessKey: this.config.getOrThrow<string>('AWS_SECRET_ACCESS_KEY'),
            },
        });
        return this.s3;
    }
}
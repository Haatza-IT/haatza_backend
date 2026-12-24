import type {} from 'multer';
import {
    ConflictException, ForbiddenException, Injectable, Logger, NotFoundException,
    ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../database/prisma.service';

export const MAX_SELFIE_BYTES = 5 * 1024 * 1024;

@Injectable()
export class VisitSelfieService {
    private readonly logger = new Logger(VisitSelfieService.name);
    private s3?: S3Client;

    constructor(
        private readonly prisma: PrismaService,
        private readonly config: ConfigService,
    ) { }

    async upload(
        bookingId: string,
        expertId: string,
        userId: string,
        file?: Express.Multer.File,
    ): Promise<{ selfieUrl: string }> {
        const type = file && this.detectType(file.buffer);
        if (!file || !type) {
            throw new UnprocessableEntityException('selfie must be a JPEG or PNG image');
        }

        const booking = await this.prisma.nest_bookings.findUnique({
            where: { booking_id: bookingId },
            select: { expert_id: true, status_label: true },
        });
        if (!booking) throw new NotFoundException('Booking not found');
        if (booking.expert_id !== expertId) {
            throw new ForbiddenException('This booking is not assigned to you');
        }
        if (booking.status_label?.trim().toLowerCase() !== 'arrived') {
            throw new ConflictException('Selfie can be uploaded only after arrival');
        }

        // Read settings here so a missing variable does not crash app startup
        const endpoint = this.config.getOrThrow<string>('AWS_ENDPOINT_URL_S3').replace(/\/+$/, '');
        const bucket = this.config.getOrThrow<string>('NEON_SELFIE_BUCKET');
        const key = `visit-selfies/${bookingId}/${randomUUID()}.${type.ext}`;
        const selfieUrl = `${endpoint}/${bucket}/${key}`;

        try {
            await this.client(endpoint).send(
                new PutObjectCommand({ Bucket: bucket, Key: key, Body: file.buffer, ContentType: type.mime }),
            );
        } catch (error) {
            this.logger.error(`Selfie upload failed for ${bookingId}: ${(error as Error).name}`);
            throw new ServiceUnavailableException('Could not upload selfie, please retry');
        }

        try {
            // Re-check expert and status in the same write
            const { count } = await this.prisma.nest_bookings.updateMany({
                where: { booking_id: bookingId, expert_id: expertId, status_label: booking.status_label },
                data: { expert_visit_selfie: selfieUrl, updated_by: userId, updated_at: new Date() },
            });
            if (count === 0) throw new ConflictException('Booking changed, please refresh');
        } catch (error) {
            await this.remove(endpoint, bucket, key);
            throw error;
        }

        return { selfieUrl };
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

    private async remove(endpoint: string, bucket: string, key: string): Promise<void> {
        try {
            await this.client(endpoint).send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
        } catch {
            this.logger.warn(`Could not delete unused selfie ${key}`);
        }
    }

    // Checks the file's first bytes, not the name or header sent by the app
    private detectType(buffer: Buffer) {
        if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
            return { ext: 'jpg', mime: 'image/jpeg' };
        }
        if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
            return { ext: 'png', mime: 'image/png' };
        }
        return null;
    }
}
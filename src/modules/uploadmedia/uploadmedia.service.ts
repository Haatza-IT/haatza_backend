import {
    BadRequestException,
    Injectable,
    Logger,
    ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { randomUUID } from 'crypto';
import { imageSize } from 'image-size';

export interface UploadedImage {
    buffer: Buffer;
    size: number;
}

const MIME_TYPES: Record<string, string> = {
    jpg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
};

@Injectable()
export class UploadMediaService {
    private readonly logger = new Logger(UploadMediaService.name);
    private client?: S3Client;

    constructor(private readonly config: ConfigService) { }

    async upload(file: UploadedImage | undefined) {
        if (!file) throw new BadRequestException('file is required');

        const extension = this.readExtension(file.buffer);

        // Date folder in India time: YYYY/MM/DD
        const datePath = new Date(Date.now() + 330 * 60 * 1000)
            .toISOString()
            .slice(0, 10)
            .split('-')
            .join('/');

        const key = `upload-media/${datePath}/${randomUUID()}.${extension}`;
        const bucket = this.config.getOrThrow<string>('NEON_SELFIE_BUCKET');
        const endpoint = this.config
            .getOrThrow<string>('AWS_ENDPOINT_URL_S3')
            .replace(/\/+$/, '');
        const mimeType = MIME_TYPES[extension];

        try {
            await this.getClient().send(
                new PutObjectCommand({
                    Bucket: bucket,
                    Key: key,
                    Body: file.buffer, // original file, not changed
                    ContentType: mimeType,
                    CacheControl: 'public, max-age=31536000, immutable',
                }),
            );
        } catch (error) {
            this.logger.error('Media upload failed', error instanceof Error ? error.stack : String(error));
            throw new ServiceUnavailableException('Could not upload media, please retry');
        }

        return {
            success: true,
            message: 'Media uploaded successfully',
            data: {
                url: `${endpoint}/${bucket}/${key}`,
                key,
                mimeType,
                size: file.size,
            },
        };
    }

    // Finds the real format from the file content
    private readExtension(buffer: Buffer) {
        const error = 'Only JPG, JPEG, PNG, or WebP images are allowed';
        try {
            const { type } = imageSize(buffer);
            if (!type || !MIME_TYPES[type]) throw new Error(error);
            return type;
        } catch {
            throw new BadRequestException(error);
        }
    }

    private getClient() {
        this.client ??= new S3Client({
            region: this.config.getOrThrow<string>('AWS_REGION'),
            endpoint: this.config.getOrThrow<string>('AWS_ENDPOINT_URL_S3'),
            forcePathStyle: true,
            credentials: {
                accessKeyId: this.config.getOrThrow<string>('AWS_ACCESS_KEY_ID'),
                secretAccessKey: this.config.getOrThrow<string>('AWS_SECRET_ACCESS_KEY'),
            },
        });
        return this.client;
    }
}
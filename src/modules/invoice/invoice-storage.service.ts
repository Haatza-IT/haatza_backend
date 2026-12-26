import { Injectable } from '@nestjs/common';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

@Injectable()
export class InvoiceStorageService {
    private client = new S3Client({
        region: process.env.AWS_REGION,
        endpoint: process.env.AWS_ENDPOINT_URL_S3,
        forcePathStyle: true,
        credentials: {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? '',
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? '',
        },
    });

    publicUrl(key: string): string {
        const endpoint = (process.env.AWS_ENDPOINT_URL_S3 ?? '').replace(/\/$/, '');
        return `${endpoint}/${process.env.NEON_SELFIE_BUCKET}/${key}`;
    }

    async upload(key: string, pdf: Buffer): Promise<void> {
        await this.client.send(
            new PutObjectCommand({
                Bucket: process.env.NEON_SELFIE_BUCKET,
                Key: key,
                Body: pdf,
                ContentType: 'application/pdf',
                CacheControl: 'no-cache, max-age=0',
            }),
        );
    }
}
import { BadRequestException, Injectable } from '@nestjs/common';

const LATEST_VERSION = '3.4.6';

// Replace this whole function with your original isNewerVersion
function isNewerVersion(latest: string, current: string): boolean {
    throw new Error('Paste original isNewerVersion here');
}

@Injectable()
export class AppVersionService {
    checkCustomerVersion(currentVersion: string) {
        if (!currentVersion) {
            throw new BadRequestException({
                status: 'error',
                message: 'currentversion query param required',
            });
        }

        const needsUpdate = isNewerVersion(LATEST_VERSION, currentVersion);

        return {
            status: 'success',
            currentVersion: currentVersion,
            latestVersion: LATEST_VERSION,
            required: true,
            result: needsUpdate ? 'update' : 'uptodate',
        };
    }
}
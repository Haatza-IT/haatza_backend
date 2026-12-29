import { BadRequestException, Injectable } from '@nestjs/common';

const LATEST_VERSION = '3.4.6';

// Standard version check. Replace with the original Wix function if you get it.
function isNewerVersion(latest: string, current: string): boolean {
    const latestParts = latest.split('.').map(Number);
    const currentParts = current.split('.').map(Number);
    const length = Math.max(latestParts.length, currentParts.length);

    for (let i = 0; i < length; i++) {
        const l = latestParts[i] || 0;
        const c = currentParts[i] || 0;
        if (l !== c) return l > c;
    }
    return false;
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
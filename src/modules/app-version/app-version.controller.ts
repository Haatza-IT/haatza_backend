import { Controller, Get, Query } from '@nestjs/common';
import { AppVersionService } from './app-version.service';

@Controller()
export class AppVersionController {
    constructor(private readonly appVersionService: AppVersionService) { }

    @Get('customercheckVersion')
    checkCustomerVersion(@Query('currentversion') currentVersion: string) {
        return this.appVersionService.checkCustomerVersion(currentVersion);
    }
}
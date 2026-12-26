import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { InvoiceMailService } from './invoice-mail.service';
import { InvoiceStorageService } from './invoice-storage.service';
import { InvoiceService } from './invoice.service';

@Module({
    imports: [PrismaModule],
    providers: [InvoiceService, InvoiceStorageService, InvoiceMailService],
    exports: [InvoiceService],
})
export class InvoiceModule { }
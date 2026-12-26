import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { InvoiceModule } from '../invoice/invoice.module';
import { CompleteController } from './complete.controller';
import { CompleteService } from './complete.service';

@Module({
    imports: [PrismaModule, InvoiceModule],
    controllers: [CompleteController],
    providers: [CompleteService],
})
export class CompleteModule { }
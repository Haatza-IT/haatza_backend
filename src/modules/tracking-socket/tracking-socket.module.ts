import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module';
import { TrackingGateway } from './tracking.gateway';

@Global()
@Module({
    imports: [PrismaModule],
    providers: [TrackingGateway],
    exports: [TrackingGateway],
})
export class TrackingSocketModule { }
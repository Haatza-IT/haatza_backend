import {
    Controller,
    Get,
    Inject,
    Query,
    Req,
    UnauthorizedException,
    UseGuards,
} from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { MemberAuthGuard } from '../../common/guards/member-auth.guard';
import { NestBookingDetailsService } from './nestbooking-details.service';
import {
    nestBookingDetailsQuerySchema,
    type NestBookingDetailsQueryDto,
} from './dto/nestbooking-details.dto';

interface AuthedRequest {
    memberUserId?: string;
    user?: {
        sub?: string;
        email?: string;
        role?: string;
    };
}

@Controller('nestbooking-details')
@UseGuards(MemberAuthGuard)
export class NestBookingDetailsController {
    constructor(
        @Inject(NestBookingDetailsService)
        private readonly service: NestBookingDetailsService,
    ) { }

    private getUserId(req: AuthedRequest): string {
        const id = req.memberUserId ?? req.user?.sub;
        if (!id) {
            throw new UnauthorizedException({
                success: false,
                message: 'Unauthorized',
                errors: [],
            });
        }
        return id;
    }

    @Get()
    async getDetails(
        @Req() req: AuthedRequest,
        @Query(new ZodValidationPipe(nestBookingDetailsQuerySchema))
        query: NestBookingDetailsQueryDto,
    ) {
        const data = await this.service.getDetails(
            query.table_id,
            this.getUserId(req),
        );
        return {
            success: true,
            message: 'Booking details retrieved successfully',
            data,
        };
    }
}

import {
    Controller,
    ForbiddenException,
    Get,
    Inject,
    Query,
    Req,
    UnauthorizedException,
    UseGuards,
} from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { MemberAuthGuard } from '../../common/guards/member-auth.guard';
import { BookingsService } from './bookings.service';
import {
    getBookingsQuerySchema,
    type GetBookingsQueryDto,
} from './dto/bookings.dto';

interface AuthedRequest {
    memberUserId?: string;
    user?: {
        sub?: string;
        email?: string;
        role?: string;
    };
}

@Controller('nest-bookings')
@UseGuards(MemberAuthGuard)
export class BookingsController {
    constructor(
        @Inject(BookingsService) private readonly bookingsService: BookingsService,
    ) { }

    /** User id always comes from the verified JWT, never from query/body/params. */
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

    /** Authorizes strictly via the token user id; optional user_id query param must match. */
    private resolveUserId(req: AuthedRequest, suppliedUserId?: string): string {
        const tokenUserId = this.getUserId(req);
        if (suppliedUserId !== undefined && suppliedUserId !== tokenUserId) {
            throw new ForbiddenException({
                success: false,
                message: 'You can only access your own bookings',
                errors: [],
            });
        }
        return tokenUserId;
    }

    @Get()
    async getMyBookings(
        @Req() req: AuthedRequest,
        @Query(new ZodValidationPipe(getBookingsQuerySchema))
        query: GetBookingsQueryDto,
    ) {
        const data = await this.bookingsService.getMyBookings(
            this.resolveUserId(req, query.user_id),
            query,
        );
        return { success: true, message: 'Bookings retrieved successfully', data };
    }
}

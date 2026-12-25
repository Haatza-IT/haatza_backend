import {
    ConnectedSocket, MessageBody, OnGatewayInit, SubscribeMessage,
    WebSocketGateway, WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../../database/prisma.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Statuses after which no more tracking updates are sent
const TRACKING_ENDED = new Set(['COMPLETED', 'CANCELLED']);

@WebSocketGateway()
export class TrackingGateway implements OnGatewayInit {
    @WebSocketServer() server!: Server;

    constructor(
        private readonly authService: AuthService,
        private readonly prisma: PrismaService,
    ) { }

    // Checks the login token before the app can connect
    afterInit(server: Server) {
        server.use(async (socket, next) => {
            try {
                const token =
                    socket.handshake.auth?.token ??
                    socket.handshake.headers.authorization?.replace('Bearer ', '');
                const payload = await this.authService.verifyAccessToken(token);
                if (!payload?.sub) throw new Error('No user');
                socket.data.userId = payload.sub;
                next();
            } catch {
                next(new Error('Unauthorized'));
            }
        });
    }

    @SubscribeMessage('track:join')
    async join(@ConnectedSocket() client: Socket, @MessageBody() bookingId: string) {
        if (typeof bookingId !== 'string' || !UUID_PATTERN.test(bookingId)) {
            return { joined: false };
        }
        const booking = await this.prisma.nest_bookings.findUnique({
            where: { booking_id: bookingId },
            select: { user_id: true },
        });
        if (!booking || booking.user_id !== client.data.userId) return { joined: false };

        await client.join(this.room(bookingId));
        return { joined: true };
    }

    sendLocation(bookingId: string, location: object) {
        this.server?.to(this.room(bookingId)).emit('location', { bookingId, location });
    }

    sendStatus(bookingId: string, status: string) {
        const room = this.room(bookingId);
        this.server?.to(room).emit('status', { bookingId, status });

        // Keep customers in the room until tracking is over
        if (TRACKING_ENDED.has(status)) {
            this.server?.in(room).socketsLeave(room);
        }
    }

    private room(bookingId: string) {
        return `booking:${bookingId}`;
    }
}
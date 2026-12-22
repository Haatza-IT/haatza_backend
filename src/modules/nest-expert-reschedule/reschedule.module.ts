import { Module } from "@nestjs/common";
import { PrismaModule } from "../../database/prisma.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { RescheduleController } from "./reschedule.controller";
import { RescheduleService } from "./reschedule.service";

@Module({
    imports: [PrismaModule, NotificationsModule],
    controllers: [RescheduleController],
    providers: [RescheduleService],
})
export class RescheduleModule { }
import { Module } from "@nestjs/common";
import { PrismaModule } from "../../database/prisma.module";
import { RescheduleController } from "./reschedule.controller";
import { RescheduleService } from "./reschedule.service";

@Module({
    imports: [PrismaModule],
    controllers: [RescheduleController],
    providers: [RescheduleService],
})
export class RescheduleModule { }
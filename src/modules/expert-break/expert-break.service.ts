import {
    BadRequestException, ConflictException, Injectable, NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { EndBreakDto, StartBreakDto } from './expert-break.dto';

const MAX_DISTANCE_METERS = 300;

@Injectable()
export class ExpertBreakService {
    constructor(private readonly prisma: PrismaService) { }

    // ---------- START BREAK ----------
    async startBreak(dto: StartBreakDto) {
        const attendance = await this.findOpenAttendance(dto.attendance_id, dto.expert_id);
        if (attendance.break_start_time) {
            throw new ConflictException('Break already started for this attendance');
        }
        const distance = await this.checkDistance(dto.expert_id, dto.latitude, dto.longitude);
        const breakStart = new Date(dto.break_start_time);

        // Conditions in the WHERE clause stop two parallel requests both succeeding
        const { count } = await this.prisma.expert_attendance.updateMany({
            where: {
                attendance_id: dto.attendance_id,
                expert_id: dto.expert_id,
                break_start_time: null,
                check_out_time: null,
            },
            data: {
                break_start_time: breakStart,
                updated_by: dto.expert_id,
                updated_at: new Date(),
            },
        });
        if (count === 0) {
            throw new ConflictException('Attendance changed, please retry');
        }

        return {
            success: true,
            message: 'Break started successfully',
            data: {
                attendance_id: dto.attendance_id,
                expert_id: dto.expert_id,
                break_start_time: breakStart,
                distance_meters: distance,
            },
        };
    }

    // ---------- END BREAK ----------
    async endBreak(dto: EndBreakDto) {
        const attendance = await this.findOpenAttendance(dto.attendance_id, dto.expert_id);
        if (!attendance.break_start_time) {
            throw new BadRequestException('Break has not been started');
        }
        if (attendance.break_end_time) {
            throw new ConflictException('Break already ended for this attendance');
        }
        const breakEnd = new Date(dto.break_end_time);
        if (breakEnd <= attendance.break_start_time) {
            throw new BadRequestException('break_end_time must be after break_start_time');
        }
        const distance = await this.checkDistance(dto.expert_id, dto.latitude, dto.longitude);

        const { count } = await this.prisma.expert_attendance.updateMany({
            where: {
                attendance_id: dto.attendance_id,
                expert_id: dto.expert_id,
                break_start_time: { not: null },
                break_end_time: null,
                check_out_time: null,
            },
            data: {
                break_end_time: breakEnd,
                updated_by: dto.expert_id,
                updated_at: new Date(),
            },
        });
        if (count === 0) {
            throw new ConflictException('Attendance changed, please retry');
        }

        return {
            success: true,
            message: 'Break ended successfully',
            data: {
                attendance_id: dto.attendance_id,
                expert_id: dto.expert_id,
                break_start_time: attendance.break_start_time,
                break_end_time: breakEnd,
                break_minutes: Math.round(
                    (breakEnd.getTime() - attendance.break_start_time.getTime()) / 60000,
                ),
                distance_meters: distance,
            },
        };
    }

    // ---------- HELPERS ----------
    private async findOpenAttendance(attendanceId: string, expertId: string) {
        const attendance = await this.prisma.expert_attendance.findFirst({
            where: { attendance_id: attendanceId, expert_id: expertId },
        });
        if (!attendance) {
            throw new NotFoundException('Attendance not found for this expert');
        }
        if (attendance.check_out_time) {
            throw new BadRequestException('Expert has already checked out');
        }
        return attendance;
    }

    // The area comes from User Master, never from the app
    private async getPrimaryAreaName(expertId: string) {
        const user = await this.prisma.userMaster.findFirst({
            where: { expertId, isNestExpert: true, status: true },
            select: { nestPrimaryLocation: true },
        });
        const areas = (user?.nestPrimaryLocation ?? [])
            .map((name) => name.trim())
            .filter(Boolean);
        if (areas.length !== 1) {
            throw new BadRequestException(
                'Exactly one primary location must be assigned to this expert',
            );
        }
        return areas[0];
    }

    private async checkDistance(expertId: string, lat: number, lng: number) {
        const areaName = await this.getPrimaryAreaName(expertId);
        const area = await this.prisma.areaMaster.findFirst({
            where: {
                areaName: { equals: areaName, mode: 'insensitive' },
                status: true,
            },
            select: { latitude: true, longitude: true },
        });
        if (!area) {
            throw new NotFoundException('Area not found or inactive');
        }
        if (area.latitude === null || area.longitude === null) {
            throw new BadRequestException('Location is not configured for this area');
        }

        const distance = Math.round(
            this.haversineMeters(lat, lng, Number(area.latitude), Number(area.longitude)),
        );
        if (distance > MAX_DISTANCE_METERS) {
            throw new BadRequestException(
                `You are ${distance} m from your assigned area (${areaName}). You must be within ${MAX_DISTANCE_METERS} m to start or end a break.`,
            );
        }
        return distance;
    }

    private haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number) {
        const R = 6371000; // Earth radius in metres
        const rad = (deg: number) => (deg * Math.PI) / 180;
        const a =
            Math.sin(rad(lat2 - lat1) / 2) ** 2 +
            Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
        return 2 * R * Math.asin(Math.sqrt(a));
    }
}
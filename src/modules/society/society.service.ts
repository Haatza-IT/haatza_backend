import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service'; // keep your existing import path
import { inBBox, pointInPolygon, preparePolygon } from '../../common/utils/geo.util';
import { CachedSociety, CheckLocationResponse } from './society.types';

const CACHE_TTL_MS = 5 * 60 * 1000;

@Injectable()
export class SocietyService {
  private readonly logger = new Logger(SocietyService.name);
  private cache: { data: CachedSociety[] | null; ts: number } = { data: null, ts: 0 };
  private loading: Promise<CachedSociety[]> | null = null;

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private async getActiveSocieties(): Promise<CachedSociety[]> {
    if (this.cache.data && Date.now() - this.cache.ts < CACHE_TTL_MS) {
      return this.cache.data;
    }

    // Prevent many concurrent requests from hitting the DB when the cache expires
    if (!this.loading) {
      this.loading = this.loadFromDb().finally(() => {
        this.loading = null;
      });
    }
    return this.loading;
  }

  private async loadFromDb(): Promise<CachedSociety[]> {
    const rows = await this.prisma.societyMaster.findMany({
      where: { isActive: true },
      select: { societyId: true, locality: true, polygon: true },
    });

    const result: CachedSociety[] = [];
    for (const row of rows) {
      const polygon = preparePolygon(row.polygon as unknown[]);
      if (!polygon) {
        this.logger.warn(`Society ${row.societyId} skipped: missing or invalid polygon`);
        continue;
      }
      result.push({
        societyId: row.societyId.toString(),
        locality: row.locality,
        polygon,
      });
    }

    this.cache = { data: result, ts: Date.now() };
    return result;
  }

  async checkLocationAvailable(
    latitude: number,
    longitude: number,
  ): Promise<CheckLocationResponse> {
    const societies = await this.getActiveSocieties();

    const matched = societies.find(
      (s) =>
        inBBox(latitude, longitude, s.polygon) &&
        pointInPolygon(latitude, longitude, s.polygon.points),
    );

    if (!matched) {
      return {
        status: true,
        message: 'nest unavailable',
        locality: '',
        societyId: '',
        polygon: [],
      };
    }

    return {
      status: true,
      message: 'nest available',
      locality: matched.locality,
      societyId: matched.societyId,
      polygon: matched.polygon.points,
    };
  }
}
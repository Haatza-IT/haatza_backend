import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';

// Change these to match the status words your checkout really saves
const COMPLETED = ['DELIVERED'];
const CANCELLED = ['CANCELLED'];
const TIME_ZONE = 'Asia/Kolkata';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const percent = (part: number, whole: number) =>
    whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;

@Injectable()
export class SellerDashboardService {
    constructor(private readonly prisma: PrismaService) { }

    async getDashboard(auth: any) {
        const seller = await this.findSeller(auth);
        const sellerId = seller.sellerId as string;

        const [totals, daily, weekly, monthly, categories, recentOrders, activeSkus] =
            await Promise.all([
                this.getTotals(sellerId),
                this.getTrend(sellerId, 'day', 7),
                this.getTrend(sellerId, 'week', 8),
                this.getTrend(sellerId, 'month', 12),
                this.getCategoryShare(sellerId),
                this.getRecentOrders(sellerId),
                this.prisma.product.count({ where: { sellerId, status: true } }),
            ]);

        return {
            seller_info: {
                seller_id: sellerId,
                store_name: seller.companyName || seller.name,
                name: seller.name,
                email: seller.email,
                phone_number: seller.phoneNumber,
            },
            popup_banner: [],
            summary: {
                total_sales: totals.sales,
                // last 30 days compared with the 30 days before
                sales_change_pct: percent(totals.current - totals.previous, totals.previous),
                total_profit: null,
                profit_margin_pct: null,
                total_orders: totals.total,
                completed_orders: totals.completed,
                pending_orders: totals.total - totals.completed - totals.cancelled,
                cancelled_orders: totals.cancelled,
                pending_payouts: null,
            },
            revenue_trend: { daily, weekly, monthly },
            product_performance: categories,
            recent_orders: recentOrders,
            payouts: {},
            store_health: {
                score: null,
                fulfillment_rate: percent(totals.completed, totals.total - totals.cancelled),
                active_skus: activeSkus,
                available_units: null,
            },
        };
    }

    private async findSeller(auth: any) {
        const ids: Prisma.UserMasterWhereInput[] = [];
        const userId = auth?.userId ?? auth?.sub;
        if (typeof userId === 'string' && userId) ids.push({ userId });
        if (typeof auth?.sellerId === 'string' && auth.sellerId) ids.push({ sellerId: auth.sellerId });
        if (!ids.length) throw new UnauthorizedException('Seller identity missing');

        const seller = await this.prisma.userMaster.findFirst({
            where: { AND: ids, isSeller: true, status: true },
            select: { sellerId: true, name: true, email: true, phoneNumber: true, companyName: true },
        });
        // Without this check, an empty sellerId could expose other sellers' data
        if (!seller?.sellerId) throw new ForbiddenException('Not an active seller');
        return seller;
    }

    private async getTotals(sellerId: string) {
        const done = Prisma.sql`UPPER(status) IN (${Prisma.join(COMPLETED)})`;
        const rows = await this.prisma.$queryRaw<
            { total: number; completed: number; cancelled: number; sales: number; current: number; previous: number }[]
        >`
      SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE ${done})::int AS completed,
        COUNT(*) FILTER (WHERE UPPER(status) IN (${Prisma.join(CANCELLED)}))::int AS cancelled,
        COALESCE(SUM(total_amount) FILTER (WHERE ${done}), 0)::float8 AS sales,
        COALESCE(SUM(total_amount) FILTER (WHERE ${done}
          AND created_at >= now() - interval '30 days'), 0)::float8 AS current,
        COALESCE(SUM(total_amount) FILTER (WHERE ${done}
          AND created_at >= now() - interval '60 days'
          AND created_at < now() - interval '30 days'), 0)::float8 AS previous
      FROM orders
      WHERE seller_id = ${sellerId}`;
        return rows[0];
    }

    private async getTrend(sellerId: string, unit: 'day' | 'week' | 'month', count: number) {
        const step = Prisma.sql`('1 ' || ${unit}::text)::interval`;
        const last = Prisma.sql`date_trunc(${unit}::text, now() AT TIME ZONE ${TIME_ZONE}::text)`;
        const rows = await this.prisma.$queryRaw<{ period: string; orders: number; sales: number }[]>`
      SELECT to_char(p.start, 'YYYY-MM-DD') AS period,
        COUNT(o.order_id)::int AS orders,
        COALESCE(SUM(o.total_amount) FILTER
          (WHERE UPPER(o.status) IN (${Prisma.join(COMPLETED)})), 0)::float8 AS sales
      FROM generate_series(${last} - ${count - 1}::int * ${step}, ${last}, ${step}) AS p(start)
      LEFT JOIN orders o ON o.seller_id = ${sellerId}
        AND o.created_at >= p.start AT TIME ZONE ${TIME_ZONE}::text
        AND o.created_at < (p.start + ${step}) AT TIME ZONE ${TIME_ZONE}::text
      GROUP BY p.start
      ORDER BY p.start`;
        return rows.map((row) => ({ ...row, profit: null }));
    }

    private async getCategoryShare(sellerId: string) {
        const rows = await this.prisma.$queryRaw<
            { category_id: string; category_name: string; sales: number }[]
        >`
      SELECT c.id AS category_id, c.name AS category_name, SUM(o.total_amount)::float8 AS sales
      FROM orders o
      JOIN products p ON p.product_id::text = o.product_id AND p.seller_id = o.seller_id
      JOIN "Category" c ON c.id = p.category_id
      WHERE o.seller_id = ${sellerId} AND UPPER(o.status) IN (${Prisma.join(COMPLETED)})
      GROUP BY c.id, c.name
      ORDER BY sales DESC`;
        const total = rows.reduce((sum, row) => sum + row.sales, 0);
        return rows.map((row) => ({ ...row, share_pct: percent(row.sales, total) }));
    }

    private async getRecentOrders(sellerId: string) {
        const orders = await this.prisma.orders.findMany({
            where: { seller_id: sellerId },
            orderBy: [{ created_at: 'desc' }, { order_id: 'desc' }],
            take: 10,
            select: {
                order_id: true, product_id: true, product_image: true, user_name: true,
                quantity: true, total_amount: true, payment_status: true, status: true, created_at: true,
            },
        });
        const products = await this.prisma.product.findMany({
            where: { sellerId, productId: { in: orders.map((o) => o.product_id).filter((id) => UUID.test(id)) } },
            select: { productId: true, productName: true },
        });
        const names = new Map(products.map((p) => [p.productId, p.productName]));

        return orders.map((o) => ({
            order_id: o.order_id,
            customer_name: o.user_name || null,
            product_name: names.get(o.product_id) ?? null,
            product_image: o.product_image || null,
            quantity: o.quantity,
            amount: Number(o.total_amount),
            payment_status: o.payment_status || null,
            delivery_status: o.status || null,
            date: o.created_at,
        }));
    }
}
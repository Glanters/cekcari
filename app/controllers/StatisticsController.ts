import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { PERMISSIONS, authorize, hasPermission } from '#services/permissions'
import StatisticsService, { DATE_FORMAT, type StatisticsPeriod } from '#services/StatisticsService'
import { paginated, paginationOf, success } from '#support/apiResponse'
import { statisticsPeriodValidator } from '#validators/statisticsValidator'

// Panjang daftar kata kunci teratas (dan kata kunci yang belum ada situsnya).
const TOP_KEYWORD_LIMIT = 10

/**
 * Superadmin: jumlah pengunjung situs dan klik semua situs. Member: klik link yang boleh dikelolanya saja,
 * tanpa angka pengunjung keseluruhan.
 */
@inject()
export default class StatisticsController {
    constructor(private readonly statistics: StatisticsService) {}

    async index(ctx: HttpContext) {
        const user = ctx.auth.getUserOrFail()
        const input = await ctx.request.validateUsing(statisticsPeriodValidator)
        const period = await this.statistics.resolvePeriod(input)
        const { page, perPage } = paginationOf(ctx, 20)
        const canViewAll = await hasPermission(user, PERMISSIONS.viewAllStatistics)
        const viewer = canViewAll ? null : user

        const [visitors, clicks, domainClicks] = await Promise.all([
            canViewAll ? this.statistics.visitorTotals(period) : Promise.resolve(null),
            this.statistics.clickTotals(viewer, period),
            this.statistics.domainClicks(viewer, period, page, perPage),
        ])

        const items = domainClicks.rows.map((row) => ({
            id: row.id,
            title: row.title,
            url: row.url,
            host: row.host,
            logo_url: row.logo_url,
            clicks: row.clicks,
            unique_clicks: row.unique_clicks,
            owner: { id: row.owner_id, name: row.owner_name, email: row.owner_email },
        }))

        return paginated(
            ctx,
            'Statistik berhasil diambil',
            items,
            {
                page,
                per_page: perPage,
                total: domainClicks.total,
                last_page: Math.max(1, Math.ceil(domainClicks.total / perPage)),
            },
            {
                range: input.from ? 'custom' : (input.range ?? '7d'),
                period: periodOf(period),
                can_view_all: canViewAll,
                visitors,
                clicks,
            }
        )
    }

    /**
     * Rekap per tanggal untuk grafik dan berkas unduhan; hari tanpa data tetap muncul dengan angka 0.
     */
    async daily(ctx: HttpContext) {
        const user = ctx.auth.getUserOrFail()
        const input = await ctx.request.validateUsing(statisticsPeriodValidator)
        const period = await this.statistics.resolvePeriod(input)
        const canViewAll = await hasPermission(user, PERMISSIONS.viewAllStatistics)
        const items = await this.statistics.dailyRecap(canViewAll ? null : user, period, canViewAll)

        return success(ctx, 'Rekap harian berhasil diambil', {
            period: periodOf(period),
            can_view_all: canViewAll,
            items,
        })
    }

    /**
     * Kata kunci yang dicari dan pemakaian aplikasi berlaku untuk seluruh carikan.id, jadi hanya superadmin.
     */
    async insights(ctx: HttpContext) {
        await authorize(ctx.auth.getUserOrFail(), PERMISSIONS.viewAllStatistics)
        const input = await ctx.request.validateUsing(statisticsPeriodValidator)
        const period = await this.statistics.resolvePeriod(input)

        const [keywords, unmatchedKeywords, searches, app] = await Promise.all([
            this.statistics.topKeywords(period, TOP_KEYWORD_LIMIT),
            this.statistics.topKeywords(period, TOP_KEYWORD_LIMIT, true),
            this.statistics.searchTotals(period),
            this.statistics.appTotals(period),
        ])

        return success(ctx, 'Statistik pencarian dan aplikasi berhasil diambil', {
            period: periodOf(period),
            searches,
            keywords,
            unmatched_keywords: unmatchedKeywords,
            app,
        })
    }
}

function periodOf(period: StatisticsPeriod) {
    return { from: period.from.toFormat(DATE_FORMAT), to: period.to.toFormat(DATE_FORMAT) }
}

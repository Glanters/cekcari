import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import { statistics } from '#config/cekcari'
import type User from '#models/user'
import { whereAccessibleTo } from '#services/domainAccess'

export const STATISTICS_RANGES = ['today', 'yesterday', '7d', '30d', 'all'] as const
export type StatisticsRange = (typeof STATISTICS_RANGES)[number]

// Batas tanggal pilihan sendiri: setahun sudah cukup untuk rekap, dan grafik harian tetap terbaca.
export const MAX_PERIOD_DAYS = 366

export const DATE_FORMAT = 'yyyy-MM-dd'

/**
 * Kedua ujung berupa pukul 00.00 waktu Indonesia dan sama-sama ikut dihitung.
 */
export type StatisticsPeriod = { from: DateTime; to: DateTime }

// Unduhan APK tidak punya ID pengunjung (visitor_key kosong), jadi yang dijumlahkan adalah kejadiannya.
const APP_TOTAL_COLUMNS = [
    db.raw(`coalesce(sum(occurrences) FILTER (WHERE event = 'apk_download'), 0) as apk_downloads`),
    db.raw(`count(DISTINCT visitor_key) FILTER (WHERE event = 'app_install') as app_installs`),
    db.raw(`count(DISTINCT visitor_key) FILTER (WHERE event = 'app_open') as app_users`),
]

export type ClickLink = {
    id: number
    title: string
    url: string
    host: string
    logo_url: string | null
    clicks: number
}

export type ClickManager = { name: string; email: string }

// Nama situs yang lebih pendek (mis. "ID") terlalu mudah cocok dengan awal judul link lain.
const MIN_MATCHED_SITE_NAME_LENGTH = 3

/**
 * Satu baris peringkat klik: situs (grup link, mis. "Indrabet") beserta semua link-nya, atau link yang
 * belum dimasukkan ke situs mana pun (kind "link"; link milik orang yang sama dengan judul sama digabung).
 */
export type SiteClickRow = {
    kind: 'site' | 'link'
    id: number
    name: string
    links: number
    clicks: number
    unique_clicks: number
    // Link dengan klik terbanyak di baris ini.
    top_link: ClickLink | null
    // Superadmin melihat siapa yang mengelola: member situs, atau pemilik link tanpa situs.
    managers: ClickManager[]
}

export type DailyRecapRow = {
    date: string
    visitors: number | null
    visits: number | null
    clicks: number
    unique_clicks: number
    // Empat angka di bawah ini bersifat menyeluruh (bukan per situs), jadi hanya untuk superadmin.
    searches: number | null
    apk_downloads: number | null
    app_installs: number | null
    app_users: number | null
}

export type KeywordRow = { keyword: string; searches: number; unmatched_searches: number }

export type AppTotals = { apk_downloads: number; app_installs: number; app_users: number }

export function today(now = DateTime.now()): DateTime {
    return now.setZone(statistics.timezone).startOf('day')
}

/**
 * Tanggal "YYYY-MM-DD" dibaca sebagai hari di waktu Indonesia; null bila bukan tanggal yang ada.
 */
export function parseCalendarDate(value: string): DateTime | null {
    const date = DateTime.fromFormat(value, DATE_FORMAT, { zone: statistics.timezone })

    return date.isValid ? date : null
}

/**
 * Rentang siap pakai; "7 hari" berarti hari ini dan 6 hari sebelumnya. "all" tidak punya awal tetap
 * dan dihitung dari data (lihat StatisticsService.resolvePeriod).
 */
export function presetPeriod(
    range: Exclude<StatisticsRange, 'all'>,
    now = DateTime.now()
): StatisticsPeriod {
    const current = today(now)

    switch (range) {
        case 'today':
            return { from: current, to: current }
        case 'yesterday':
            return { from: current.minus({ days: 1 }), to: current.minus({ days: 1 }) }
        case '7d':
            return { from: current.minus({ days: 6 }), to: current }
        case '30d':
            return { from: current.minus({ days: 29 }), to: current }
    }
}

export function periodDays(period: StatisticsPeriod): string[] {
    const days: string[] = []

    for (let day = period.from; day <= period.to; day = day.plus({ days: 1 })) {
        days.push(day.toFormat(DATE_FORMAT))
    }

    return days
}

/**
 * viewer null berarti semua link (superadmin); selain itu hanya link yang boleh diakses pengguna itu
 * (di situs yang dibagikan kepadanya, atau link lamanya sendiri).
 */
export default class StatisticsService {
    async resolvePeriod(input: {
        range?: StatisticsRange
        from?: string
        to?: string
    }): Promise<StatisticsPeriod> {
        const from = input.from ? parseCalendarDate(input.from) : null
        const to = input.to ? parseCalendarDate(input.to) : null

        if (from && to) {
            return { from, to }
        }

        const range = input.range ?? '7d'

        if (range !== 'all') {
            return presetPeriod(range)
        }

        return { from: (await this.firstRecordedDay()) ?? today(), to: today() }
    }

    async visitorTotals(period: StatisticsPeriod): Promise<{ unique: number; visits: number }> {
        const row = await this.visitsIn(period)
            .select(
                db.raw('count(distinct visitor_key) as unique_visitors'),
                db.raw('coalesce(sum(views), 0) as visits')
            )
            .first()

        return { unique: Number(row?.unique_visitors ?? 0), visits: Number(row?.visits ?? 0) }
    }

    async clickTotals(
        viewer: User | null,
        period: StatisticsPeriod
    ): Promise<{ total: number; unique: number }> {
        const row = await this.clicksIn(viewer, period)
            .select(
                db.raw('count(*) as total_clicks'),
                db.raw('count(distinct c.visitor_key) as unique_clicks')
            )
            .first()

        return { total: Number(row?.total_clicks ?? 0), unique: Number(row?.unique_clicks ?? 0) }
    }

    /**
     * Satu baris untuk setiap tanggal dalam periode, termasuk hari tanpa kunjungan atau klik,
     * supaya grafik dan rekap tidak melompati tanggal. Angka pengunjung null bila viewer tidak boleh melihatnya.
     */
    async dailyRecap(
        viewer: User | null,
        period: StatisticsPeriod,
        includeVisitors: boolean
    ): Promise<DailyRecapRow[]> {
        const clickDay = `to_char(c.clicked_at AT TIME ZONE '${statistics.timezone}', 'YYYY-MM-DD')`
        const none = Promise.resolve([] as Record<string, string>[])

        const [visitRows, clickRows, searchRows, appRows] = await Promise.all([
            includeVisitors
                ? this.visitsIn(period)
                      .groupBy('visited_on')
                      .select(
                          db.raw(`to_char(visited_on, 'YYYY-MM-DD') as day`),
                          db.raw('count(*) as visitors'),
                          db.raw('sum(views) as visits')
                      )
                : none,
            this.clicksIn(viewer, period)
                .groupByRaw(clickDay)
                .select(
                    db.raw(`${clickDay} as day`),
                    db.raw('count(*) as clicks'),
                    db.raw('count(distinct c.visitor_key) as unique_clicks')
                ),
            includeVisitors
                ? this.keywordsIn(period)
                      .groupBy('searched_on')
                      .select(
                          db.raw(`to_char(searched_on, 'YYYY-MM-DD') as day`),
                          db.raw('sum(searches) as searches')
                      )
                : none,
            includeVisitors
                ? this.appEventsIn(period)
                      .groupBy('occurred_on')
                      .select(
                          db.raw(`to_char(occurred_on, 'YYYY-MM-DD') as day`),
                          ...APP_TOTAL_COLUMNS
                      )
                : none,
        ])

        const byDay = (rows: Record<string, string>[]) => new Map(rows.map((row) => [row.day, row]))
        const visitsByDay = byDay(visitRows)
        const clicksByDay = byDay(clickRows)
        const searchesByDay = byDay(searchRows)
        const appByDay = byDay(appRows)
        const countOf = (row: Record<string, string> | undefined, key: string) =>
            includeVisitors ? Number(row?.[key] ?? 0) : null

        return periodDays(period).map((date) => {
            const click = clicksByDay.get(date)

            return {
                date,
                visitors: countOf(visitsByDay.get(date), 'visitors'),
                visits: countOf(visitsByDay.get(date), 'visits'),
                clicks: Number(click?.clicks ?? 0),
                unique_clicks: Number(click?.unique_clicks ?? 0),
                searches: countOf(searchesByDay.get(date), 'searches'),
                apk_downloads: countOf(appByDay.get(date), 'apk_downloads'),
                app_installs: countOf(appByDay.get(date), 'app_installs'),
                app_users: countOf(appByDay.get(date), 'app_users'),
            }
        })
    }

    /**
     * Kata kunci paling sering dicari. unmatchedOnly: kata kunci yang dicari tetapi tidak menemukan situs
     * carikan.id, sebagai petunjuk situs apa yang perlu ditambahkan.
     */
    async topKeywords(
        period: StatisticsPeriod,
        limit: number,
        unmatchedOnly = false
    ): Promise<KeywordRow[]> {
        const sortColumn = unmatchedOnly ? 'unmatched_searches' : 'searches'
        const rows = await this.keywordsIn(period)
            .groupBy('keyword')
            .select(
                'keyword',
                db.raw('sum(searches) as searches'),
                db.raw('sum(unmatched_searches) as unmatched_searches')
            )
            .if(unmatchedOnly, (query) => query.havingRaw('sum(unmatched_searches) > 0'))
            .orderBy(sortColumn, 'desc')
            .orderBy('keyword', 'asc')
            .limit(limit)

        return rows.map((row: Record<string, string>) => ({
            keyword: row.keyword,
            searches: Number(row.searches),
            unmatched_searches: Number(row.unmatched_searches),
        }))
    }

    async searchTotals(
        period: StatisticsPeriod
    ): Promise<{ total: number; unmatched: number; keywords: number }> {
        const row = await this.keywordsIn(period)
            .select(
                db.raw('coalesce(sum(searches), 0) as total'),
                db.raw('coalesce(sum(unmatched_searches), 0) as unmatched'),
                db.raw('count(distinct keyword) as keywords')
            )
            .first()

        return {
            total: Number(row?.total ?? 0),
            unmatched: Number(row?.unmatched ?? 0),
            keywords: Number(row?.keywords ?? 0),
        }
    }

    /**
     * Pemasang dan pengguna aplikasi dihitung sekali per browser dalam periode; unduhan APK dijumlahkan.
     */
    async appTotals(period: StatisticsPeriod): Promise<AppTotals> {
        const row = await this.appEventsIn(period)
            .select(...APP_TOTAL_COLUMNS)
            .first()

        return {
            apk_downloads: Number(row?.apk_downloads ?? 0),
            app_installs: Number(row?.app_installs ?? 0),
            app_users: Number(row?.app_users ?? 0),
        }
    }

    /**
     * Peringkat klik per situs (grup link), termasuk yang belum diklik, urut dari klik terbanyak.
     * Link di situs yang sama dijumlahkan; pengunjung yang mengklik beberapa link di satu situs dihitung
     * sekali. Link yang belum dimasukkan pengelolanya ke situs tetap digabung agar nama yang sama tidak
     * muncul berkali-kali (lihat groupedDomains).
     */
    async siteClicks(
        viewer: User | null,
        period: StatisticsPeriod,
        page: number,
        perPage: number
    ): Promise<{ rows: SiteClickRow[]; total: number }> {
        const [start, end] = this.periodInstants(period)
        const withClicks = () =>
            db.from(this.groupedDomains(viewer).as('g')).leftJoin('domain_clicks as c', (join) => {
                join.on('c.domain_id', '=', 'g.domain_id')
                    .andOnVal('c.clicked_at', '>=', start)
                    .andOnVal('c.clicked_at', '<', end)
            })

        const countRow = await db
            .from(this.groupedDomains(viewer).as('g'))
            .select(db.raw('count(DISTINCT g.group_key) as total'))
            .first()

        const groups = await withClicks()
            .groupBy('g.group_key', 'g.site_id')
            .select(
                'g.group_key',
                db.raw(`CASE WHEN g.site_id IS NULL THEN 'link' ELSE 'site' END as kind`),
                db.raw('coalesce(g.site_id, min(g.domain_id)) as id'),
                db.raw('coalesce(min(g.site_name), min(g.title)) as name'),
                db.raw('count(DISTINCT g.domain_id) as links'),
                db.raw('count(c.id) as clicks'),
                db.raw('count(DISTINCT c.visitor_key) as unique_clicks')
            )
            .orderBy('clicks', 'desc')
            .orderBy('name', 'asc')
            .orderBy('id', 'asc')
            .limit(perPage)
            .offset((page - 1) * perPage)

        const groupKeys = groups.map((row) => row.group_key as string)
        const siteIds = groups.filter((row) => row.kind === 'site').map((row) => Number(row.id))
        const linkIds = groups.filter((row) => row.kind === 'link').map((row) => Number(row.id))
        const [topLinks, managers] = await Promise.all([
            this.topLinksOf(withClicks, groupKeys),
            viewer === null ? this.managersOf(siteIds, linkIds) : Promise.resolve(new Map()),
        ])

        return {
            rows: groups.map((row: Record<string, string>) => ({
                kind: row.kind as SiteClickRow['kind'],
                id: Number(row.id),
                name: row.name,
                links: Number(row.links),
                clicks: Number(row.clicks),
                unique_clicks: Number(row.unique_clicks),
                top_link: topLinks.get(row.group_key) ?? null,
                managers: managers.get(`${row.kind}:${row.id}`) ?? [],
            })),
            total: Number(countRow?.total ?? 0),
        }
    }

    /**
     * Setiap link beserta baris peringkatnya (group_key). Banyak pengelola belum memasukkan semua
     * link-nya ke situs, sehingga "DINGDONGTOGEL" bisa muncul sebagai situs dan sebagai link lepas.
     * Link tanpa situs karena itu digabung:
     * - ke situs yang pemilik link-nya menjadi member, bila judul link diawali nama situs itu
     *   sebagai kata utuh (nama terpanjang menang, mis. "LUNATOGEL Bandar Togel" ke situs LUNATOGEL);
     * - bila tidak ada, dengan link lain milik orang yang sama yang judulnya sama persis.
     * Hanya cara menghitung statistik; link di panel tidak dipindahkan ke situs mana pun.
     */
    private groupedDomains(viewer: User | null) {
        return (
            db
                .from('domains as d')
                // Situs yang dihapus melepas link-nya, jadi link itu dihitung sebagai link tanpa situs.
                .leftJoin('sites as s', (join) => {
                    join.on('s.id', '=', 'd.site_id').andOnNull('s.deleted_at')
                })
                .joinRaw(
                    `LEFT JOIN LATERAL (
                        SELECT ns.id, ns.name
                        FROM sites ns
                        JOIN site_user nsu ON nsu.site_id = ns.id AND nsu.user_id = d.user_id
                        WHERE s.id IS NULL
                            AND ns.deleted_at IS NULL
                            AND char_length(btrim(ns.name)) >= ?
                            AND upper(left(d.title, char_length(btrim(ns.name)))) = upper(btrim(ns.name))
                            AND substr(d.title, char_length(btrim(ns.name)) + 1, 1) !~ '[[:alnum:]]'
                        ORDER BY char_length(btrim(ns.name)) DESC, ns.id ASC
                        LIMIT 1
                    ) named_site ON true`,
                    [MIN_MATCHED_SITE_NAME_LENGTH]
                )
                .whereNull('d.deleted_at')
                .if(viewer !== null, (query) => whereAccessibleTo(query, viewer!, 'd'))
                .select(
                    'd.id as domain_id',
                    'd.title',
                    'd.url',
                    'd.host',
                    'd.logo_url',
                    db.raw('coalesce(s.id, named_site.id) as site_id'),
                    db.raw('coalesce(s.name, named_site.name) as site_name'),
                    db.raw(
                        `CASE WHEN coalesce(s.id, named_site.id) IS NOT NULL
                            THEN 'site:' || coalesce(s.id, named_site.id)
                            ELSE 'link:' || d.user_id || ':' || lower(regexp_replace(btrim(d.title), '\\s+', ' ', 'g'))
                        END as group_key`
                    )
                )
        )
    }

    // Link dengan klik terbanyak per baris peringkat; untuk baris tanpa klik, link yang paling lama.
    private async topLinksOf(
        withClicks: () => ReturnType<typeof db.from>,
        groupKeys: string[]
    ): Promise<Map<string, ClickLink>> {
        if (groupKeys.length === 0) {
            return new Map()
        }

        const rows = await withClicks()
            .whereIn('g.group_key', groupKeys)
            .groupBy('g.group_key', 'g.domain_id', 'g.title', 'g.url', 'g.host', 'g.logo_url')
            .select(
                'g.group_key',
                'g.domain_id as id',
                'g.title',
                'g.url',
                'g.host',
                'g.logo_url',
                db.raw('count(c.id) as clicks')
            )
            .orderBy('clicks', 'desc')
            .orderBy('g.domain_id', 'asc')

        const topLinks = new Map<string, ClickLink>()

        for (const row of rows) {
            if (!topLinks.has(row.group_key)) {
                topLinks.set(row.group_key, {
                    id: Number(row.id),
                    title: row.title,
                    url: row.url,
                    host: row.host,
                    logo_url: row.logo_url,
                    clicks: Number(row.clicks),
                })
            }
        }

        return topLinks
    }

    private async managersOf(
        siteIds: number[],
        linkIds: number[]
    ): Promise<Map<string, ClickManager[]>> {
        const [members, owners] = await Promise.all([
            db
                .from('site_user')
                .join('users', 'users.id', 'site_user.user_id')
                .whereIn('site_user.site_id', siteIds)
                .orderBy('users.name')
                .select('site_user.site_id as ref_id', 'users.name', 'users.email'),
            db
                .from('domains')
                .join('users', 'users.id', 'domains.user_id')
                .whereIn('domains.id', linkIds)
                .select('domains.id as ref_id', 'users.name', 'users.email'),
        ])

        const managers = new Map<string, ClickManager[]>()
        const add = (key: string, row: Record<string, string>) =>
            managers.set(key, [...(managers.get(key) ?? []), { name: row.name, email: row.email }])

        members.forEach((row) => add(`site:${row.ref_id}`, row))
        owners.forEach((row) => add(`link:${row.ref_id}`, row))

        return managers
    }

    private keywordsIn(period: StatisticsPeriod) {
        return db.from('search_keyword_stats').whereBetween('searched_on', this.periodDates(period))
    }

    private appEventsIn(period: StatisticsPeriod) {
        return db.from('app_events').whereBetween('occurred_on', this.periodDates(period))
    }

    private periodDates(period: StatisticsPeriod): [string, string] {
        return [period.from.toFormat(DATE_FORMAT), period.to.toFormat(DATE_FORMAT)]
    }

    private visitsIn(period: StatisticsPeriod) {
        return db
            .from('site_visits')
            .whereBetween('visited_on', [
                period.from.toFormat(DATE_FORMAT),
                period.to.toFormat(DATE_FORMAT),
            ])
    }

    private clicksIn(viewer: User | null, period: StatisticsPeriod) {
        const [start, end] = this.periodInstants(period)

        return db
            .from('domain_clicks as c')
            .join('domains as d', 'd.id', 'c.domain_id')
            .whereNull('d.deleted_at')
            .if(viewer !== null, (query) => whereAccessibleTo(query, viewer!, 'd'))
            .where('c.clicked_at', '>=', start)
            .where('c.clicked_at', '<', end)
    }

    /**
     * Klik disimpan sebagai waktu UTC; batasnya pukul 00.00 hari pertama sampai 00.00 sesudah hari terakhir.
     */
    private periodInstants(period: StatisticsPeriod): [Date, Date] {
        return [period.from.toJSDate(), period.to.plus({ days: 1 }).toJSDate()]
    }

    private async firstRecordedDay(): Promise<DateTime | null> {
        const result = await db.rawQuery(
            `SELECT least(
                (SELECT min(visited_on) FROM site_visits),
                (SELECT min(clicked_at AT TIME ZONE '${statistics.timezone}')::date FROM domain_clicks)
            )::text AS first_day`
        )
        const firstDay: string | null = result.rows[0]?.first_day ?? null

        return firstDay ? parseCalendarDate(firstDay) : null
    }
}

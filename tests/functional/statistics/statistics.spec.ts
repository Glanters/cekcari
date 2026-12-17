import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import { createSuperadmin, createUser, resetLimiters } from '#tests/functional/auth/authHelpers'
import { createDomain } from '#tests/functional/domains/domainHelpers'
import Site from '#models/Site'
import { panel, search } from '#tests/helpers'
import { visitorKeyOf } from '#services/VisitTracker'

async function insertClick(domainId: number, visitorId: string, clickedAt = DateTime.now()) {
    await db.table('domain_clicks').insert({
        domain_id: domainId,
        visitor_key: visitorKeyOf(visitorId),
        is_promoted: false,
        clicked_at: clickedAt.toJSDate(),
        created_at: clickedAt.toJSDate(),
        updated_at: clickedAt.toJSDate(),
    })
}

test.group('Pencatatan kunjungan dan klik', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())
    group.each.setup(() => resetLimiters())

    test('menghitung satu pengunjung per hari beserta jumlah kunjungannya, tanpa token CSRF', async ({
        client,
        assert,
    }) => {
        const visitor = randomUUID()

        for (const visitorId of [visitor, visitor, randomUUID()]) {
            const response = await search(client)
                .post('/api/v1/visits')
                .json({ visitor_id: visitorId })
            response.assertStatus(200)
        }

        const rows = await db.from('site_visits').orderBy('views', 'desc')
        assert.lengthOf(rows, 2)
        assert.equal(rows[0].views, 2)
        assert.equal(rows[0].visitor_key, visitorKeyOf(visitor))
        assert.notInclude(JSON.stringify(rows), visitor)
    })

    test('menolak ID pengunjung yang bukan UUID', async ({ client }) => {
        const response = await search(client)
            .post('/api/v1/visits')
            .json({ visitor_id: 'bukan-uuid' })

        response.assertStatus(422)
    })

    test('mencatat klik situs sekali untuk klik beruntun dan menolak situs yang dihapus', async ({
        client,
        assert,
    }) => {
        const domain = await createDomain()
        const removed = await createDomain({ deletedAt: DateTime.now() })
        const visitorId = randomUUID()

        for (let click = 1; click <= 2; click++) {
            const response = await search(client)
                .post('/api/v1/domain-clicks')
                .json({ visitor_id: visitorId, domain_id: domain.id, is_promoted: true })
            response.assertStatus(200)
        }

        const removedResponse = await search(client)
            .post('/api/v1/domain-clicks')
            .json({ visitor_id: visitorId, domain_id: removed.id })
        removedResponse.assertStatus(404)

        const clicks = await db.from('domain_clicks')
        assert.lengthOf(clicks, 1)
        assert.equal(Number(clicks[0].domain_id), domain.id)
        // Klaim is_promoted dari browser diabaikan; yang dipakai status situs di database.
        assert.isFalse(clicks[0].is_promoted)
    })

    test('pencatat hanya ada di domain pencarian', async ({ client }) => {
        const response = await panel(client)
            .post('/api/v1/visits')
            .json({ visitor_id: randomUUID() })

        response.assertStatus(404)
    })
})

test.group('Statistik di panel', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())
    group.each.setup(() => resetLimiters())

    test('superadmin melihat pengunjung dan klik semua situs, urut dari klik terbanyak', async ({
        client,
        assert,
    }) => {
        const admin = await createSuperadmin()
        const member = await createUser()
        const popular = await createDomain({}, member)
        const quiet = await createDomain({}, admin)
        const [first, second] = [randomUUID(), randomUUID()]

        await insertClick(popular.id, first)
        await insertClick(popular.id, second)
        await insertClick(popular.id, second, DateTime.now().minus({ minutes: 5 }))
        await insertClick(quiet.id, first)
        await search(client).post('/api/v1/visits').json({ visitor_id: first })
        await search(client).post('/api/v1/visits').json({ visitor_id: first })
        await search(client).post('/api/v1/visits').json({ visitor_id: second })

        const response = await panel(client).get('/api/v1/statistics?range=today').loginAs(admin)

        response.assertStatus(200)
        response.assertBodyContains({
            data: {
                range: 'today',
                can_view_all: true,
                visitors: { unique: 2, visits: 3 },
                clicks: { total: 4, unique: 2 },
            },
        })
        const items = response.body().data.items
        assert.deepEqual(
            items.map((item: { id: number; clicks: number; unique_clicks: number }) => [
                item.id,
                item.clicks,
                item.unique_clicks,
            ]),
            [
                [popular.id, 3, 2],
                [quiet.id, 1, 1],
            ]
        )
        // Link tanpa situs tampil sendiri, dengan pemiliknya sebagai pengelola.
        assert.equal(items[0].kind, 'link')
        assert.equal(items[0].top_link.host, popular.host)
        assert.deepEqual(items[0].managers, [{ name: member.name, email: member.email }])
    })

    test('klik dijumlahkan per situs (grup link), bukan per domain', async ({ client, assert }) => {
        const admin = await createSuperadmin()
        const [rina, budi] = [await createUser(), await createUser()]
        const site = await Site.create({ name: 'Indrabet' })
        await site.related('members').attach([rina.id, budi.id])
        const removedSite = await Site.create({ name: 'Lama', deletedAt: DateTime.now() })

        const main = await createDomain({ siteId: site.id, title: 'Indrabet Utama' }, rina)
        const mirror = await createDomain({ siteId: site.id, title: 'Indrabet Cadangan' }, budi)
        const quiet = await createDomain({ siteId: site.id }, rina)
        const loose = await createDomain({ title: 'Link Lepas', siteId: removedSite.id }, admin)
        const [first, second] = [randomUUID(), randomUUID()]

        await insertClick(main.id, first)
        await insertClick(mirror.id, first)
        await insertClick(mirror.id, second)
        await insertClick(loose.id, first)

        const response = await panel(client).get('/api/v1/statistics?range=today').loginAs(admin)

        response.assertStatus(200)
        const items = response.body().data.items
        assert.equal(response.body().data.pagination.total, 2)
        assert.deepEqual(
            items.map((item: Record<string, unknown>) => [
                item.kind,
                item.id,
                item.name,
                item.links,
                item.clicks,
                item.unique_clicks,
            ]),
            [
                // Pengunjung pertama mengklik dua link Indrabet, tetapi dihitung sekali.
                ['site', site.id, 'Indrabet', 3, 3, 2],
                // Situsnya sudah dihapus, jadi link ini tampil sendiri.
                ['link', loose.id, 'Link Lepas', 1, 1, 1],
            ]
        )
        assert.equal(items[0].top_link.id, mirror.id)
        assert.notEqual(items[0].top_link.id, quiet.id)
        assert.sameMembers(
            items[0].managers.map((manager: { email: string }) => manager.email),
            [rina.email, budi.email]
        )
    })

    test('link yang belum masuk situs digabung ke situs pengelolanya atau ke link bernama sama', async ({
        client,
        assert,
    }) => {
        const admin = await createSuperadmin()
        const [alex, yofvi, other] = [await createUser(), await createUser(), await createUser()]
        const site = await Site.create({ name: 'DINGDONGTOGEL' })
        await site.related('members').attach([alex.id])

        const grouped = await createDomain({ siteId: site.id, title: 'DINGDONGTOGEL' }, alex)
        const looseOfSite = await createDomain(
            { title: 'DINGDONGTOGEL | SITUS TOGEL ONLINE TERBAIK' },
            alex
        )
        // Nama situs harus kata utuh di awal judul, dan pemilik link harus member situs itu.
        const longerName = await createDomain({ title: 'DINGDONGTOGEL88 Resmi' }, alex)
        const otherOwner = await createDomain({ title: 'DINGDONGTOGEL Alternatif' }, other)
        const latotoA = await createDomain({ title: 'LATOTO LINK ALTERNATIF DAFTAR LOGIN' }, yofvi)
        const latotoB = await createDomain(
            { title: 'LATOTO  link alternatif daftar login ' },
            yofvi
        )

        for (const domain of [
            grouped,
            looseOfSite,
            looseOfSite,
            latotoA,
            latotoB,
            longerName,
            otherOwner,
        ]) {
            await insertClick(domain.id, randomUUID())
        }

        const response = await panel(client).get('/api/v1/statistics?range=today').loginAs(admin)

        response.assertStatus(200)
        const items = response.body().data.items
        assert.equal(response.body().data.pagination.total, 4)
        assert.sameDeepMembers(
            items.map((item: Record<string, unknown>) => [
                item.kind,
                item.id,
                item.links,
                item.clicks,
            ]),
            [
                ['site', site.id, 2, 3],
                ['link', latotoA.id, 2, 2],
                ['link', longerName.id, 1, 1],
                ['link', otherOwner.id, 1, 1],
            ]
        )
        const latoto = items.find((item: { id: number }) => item.id === latotoA.id)
        assert.deepEqual(
            latoto.managers.map((manager: { email: string }) => manager.email),
            [yofvi.email]
        )
        assert.equal(items[0].top_link.id, looseOfSite.id)
    })

    test('member hanya melihat klik situs miliknya tanpa angka pengunjung', async ({
        client,
        assert,
    }) => {
        const member = await createUser()
        const own = await createDomain({}, member)
        const others = await createDomain()
        await insertClick(own.id, randomUUID())
        await insertClick(others.id, randomUUID())

        const response = await panel(client).get('/api/v1/statistics').loginAs(member)

        response.assertStatus(200)
        response.assertBodyContains({
            data: { can_view_all: false, visitors: null, clicks: { total: 1, unique: 1 } },
        })
        assert.deepEqual(
            response.body().data.items.map((item: { id: number }) => item.id),
            [own.id]
        )
    })

    test('rentang waktu memisahkan klik lama dari klik hari ini', async ({ client }) => {
        const admin = await createSuperadmin()
        const domain = await createDomain({}, admin)
        await insertClick(domain.id, randomUUID(), DateTime.now().minus({ days: 10 }))
        await insertClick(domain.id, randomUUID())

        const today = await panel(client).get('/api/v1/statistics?range=today').loginAs(admin)
        today.assertBodyContains({ data: { clicks: { total: 1 } } })

        const month = await panel(client).get('/api/v1/statistics?range=30d').loginAs(admin)
        month.assertBodyContains({ data: { clicks: { total: 2 } } })

        const invalid = await panel(client).get('/api/v1/statistics?range=setahun').loginAs(admin)
        invalid.assertStatus(422)
    })

    test('statistik hanya untuk akun yang sudah masuk', async ({ client }) => {
        const response = await panel(client).get('/api/v1/statistics')

        response.assertStatus(401)
    })
})

async function insertVisit(visitedOn: string, views: number, visitorId = randomUUID()) {
    const now = new Date()
    await db.table('site_visits').insert({
        visitor_key: visitorKeyOf(visitorId),
        visited_on: visitedOn,
        views,
        created_at: now,
        updated_at: now,
    })
}

const noAppActivity = { searches: 0, apk_downloads: 0, app_installs: 0, app_users: 0 }

const jakarta = (value: string) =>
    DateTime.fromISO(value, { zone: 'Asia/Jakarta' }) as DateTime<true>

test.group('Rekap harian statistik', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())
    group.each.setup(() => resetLimiters())

    test('superadmin mendapat satu baris per tanggal, termasuk hari kosong, menurut jam Indonesia', async ({
        client,
        assert,
    }) => {
        const admin = await createSuperadmin()
        const domain = await createDomain({}, admin)
        const returning = randomUUID()

        await insertVisit('2026-03-01', 3, returning)
        await insertVisit('2026-03-01', 1)
        await insertVisit('2026-03-03', 2, returning)
        // 23.30 WIB masih tanggal 1 walaupun di UTC sudah sore; 00.30 WIB sudah tanggal 3.
        await insertClick(domain.id, returning, jakarta('2026-03-01T23:30:00'))
        await insertClick(domain.id, returning, jakarta('2026-03-03T00:30:00'))
        await insertClick(domain.id, randomUUID(), jakarta('2026-03-03T10:00:00'))
        await insertClick(domain.id, randomUUID(), jakarta('2026-03-04T00:00:00'))

        const response = await panel(client)
            .get('/api/v1/statistics/daily-recaps?from=2026-03-01&to=2026-03-03')
            .loginAs(admin)

        response.assertStatus(200)
        assert.deepEqual(response.body().data, {
            period: { from: '2026-03-01', to: '2026-03-03' },
            can_view_all: true,
            items: [
                {
                    date: '2026-03-01',
                    visitors: 2,
                    visits: 4,
                    clicks: 1,
                    unique_clicks: 1,
                    ...noAppActivity,
                },
                {
                    date: '2026-03-02',
                    visitors: 0,
                    visits: 0,
                    clicks: 0,
                    unique_clicks: 0,
                    ...noAppActivity,
                },
                {
                    date: '2026-03-03',
                    visitors: 1,
                    visits: 2,
                    clicks: 2,
                    unique_clicks: 2,
                    ...noAppActivity,
                },
            ],
        })

        // Ringkasan periode yang sama: pengunjung unik dihitung sekali walau datang di dua hari.
        const summary = await panel(client)
            .get('/api/v1/statistics?from=2026-03-01&to=2026-03-03')
            .loginAs(admin)
        summary.assertBodyContains({
            data: {
                range: 'custom',
                period: { from: '2026-03-01', to: '2026-03-03' },
                visitors: { unique: 2, visits: 6 },
                clicks: { total: 3, unique: 2 },
            },
        })
    })

    test('member hanya mendapat klik situsnya, tanpa angka pengunjung', async ({
        client,
        assert,
    }) => {
        const member = await createUser()
        const own = await createDomain({}, member)
        const others = await createDomain()
        await insertVisit('2026-03-01', 5)
        await insertClick(own.id, randomUUID(), jakarta('2026-03-01T09:00:00'))
        await insertClick(others.id, randomUUID(), jakarta('2026-03-01T09:00:00'))

        const response = await panel(client)
            .get('/api/v1/statistics/daily-recaps?from=2026-03-01&to=2026-03-01')
            .loginAs(member)

        response.assertStatus(200)
        assert.deepEqual(response.body().data.items, [
            {
                date: '2026-03-01',
                visitors: null,
                visits: null,
                clicks: 1,
                unique_clicks: 1,
                searches: null,
                apk_downloads: null,
                app_installs: null,
                app_users: null,
            },
        ])
    })

    test('rentang "kemarin" hanya berisi tanggal kemarin', async ({ client, assert }) => {
        const admin = await createSuperadmin()
        const yesterday = DateTime.now().setZone('Asia/Jakarta').minus({ days: 1 })

        const response = await panel(client)
            .get('/api/v1/statistics/daily-recaps?range=yesterday')
            .loginAs(admin)

        response.assertStatus(200)
        assert.deepEqual(
            response.body().data.items.map((item: { date: string }) => item.date),
            [yesterday.toISODate()]
        )
    })

    test('menolak tanggal yang salah, terbalik, di masa depan, atau terlalu panjang', async ({
        client,
    }) => {
        const admin = await createSuperadmin()
        const tomorrow = DateTime.now().setZone('Asia/Jakarta').plus({ days: 1 }).toISODate()
        const invalidQueries = [
            'from=2026-02-30&to=2026-03-01',
            'from=2026-03-05&to=2026-03-01',
            `from=2026-03-01&to=${tomorrow}`,
            'from=2024-01-01&to=2025-06-01',
            'from=2026-03-01',
            'range=setahun',
        ]

        for (const query of invalidQueries) {
            const response = await panel(client)
                .get(`/api/v1/statistics/daily-recaps?${query}`)
                .loginAs(admin)
            response.assertStatus(422)
        }
    })

    test('rekap harian hanya untuk akun yang sudah masuk', async ({ client }) => {
        const response = await panel(client).get('/api/v1/statistics/daily-recaps')

        response.assertStatus(401)
    })
})

test.group('Statistik kata kunci dan aplikasi', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())
    group.each.setup(() => resetLimiters())
    // Pengujian pencarian lain juga mencatat kata kunci; dikosongkan di dalam transaksi supaya hitungannya pasti.
    group.each.setup(async () => {
        await db.from('search_keyword_stats').delete()
        await db.from('app_events').delete()
    })

    test('mencatat kata kunci halaman pertama dalam bentuk baku, termasuk yang tidak ada situsnya', async ({
        client,
        assert,
    }) => {
        const admin = await createSuperadmin()
        await createDomain({ title: 'Situs Toto Resmi', host: 'resmi.test' })

        for (const query of ['situs%20toto', 'Situs%20%20TOTO', 'situs%20toto&page=2', 'qwxzv']) {
            const response = await search(client).get(`/api/v1/search-results?q=${query}`)
            response.assertStatus(200)
        }

        const response = await panel(client)
            .get('/api/v1/statistics/insights?range=today')
            .loginAs(admin)

        response.assertStatus(200)
        const data = response.body().data
        assert.deepEqual(data.searches, { total: 3, unmatched: 1, keywords: 2 })
        assert.deepEqual(data.keywords, [
            { keyword: 'situs toto', searches: 2, unmatched_searches: 0 },
            { keyword: 'qwxzv', searches: 1, unmatched_searches: 1 },
        ])
        assert.deepEqual(data.unmatched_keywords, [
            { keyword: 'qwxzv', searches: 1, unmatched_searches: 1 },
        ])
        // Yang disimpan hanya jumlah per kata kunci per hari, tanpa ID pengunjung.
        assert.notProperty((await db.from('search_keyword_stats').first())!, 'visitor_key')
    })

    test('mencatat pemasangan dan pembukaan aplikasi sekali per pengunjung per hari', async ({
        client,
        assert,
    }) => {
        const admin = await createSuperadmin()
        const [first, second] = [randomUUID(), randomUUID()]
        const events = [
            [first, 'app_install'],
            [first, 'app_open'],
            [first, 'app_open'],
            [second, 'app_open'],
        ]

        for (const [visitorId, event] of events) {
            const response = await search(client)
                .post('/api/v1/app-events')
                .json({ visitor_id: visitorId, event })
            response.assertStatus(200)
        }

        const invalid = await search(client)
            .post('/api/v1/app-events')
            .json({ visitor_id: first, event: 'apk_download' })
        invalid.assertStatus(422)

        const response = await panel(client)
            .get('/api/v1/statistics/insights?range=7d')
            .loginAs(admin)
        assert.deepEqual(response.body().data.app, {
            apk_downloads: 0,
            app_installs: 1,
            app_users: 2,
        })

        const daily = await panel(client)
            .get('/api/v1/statistics/daily-recaps?range=today')
            .loginAs(admin)
        assert.deepInclude(daily.body().data.items[0], {
            app_installs: 1,
            app_users: 2,
            apk_downloads: 0,
        })
    })

    test('kata kunci dan aplikasi hanya untuk superadmin', async ({ client }) => {
        const member = await createUser()

        const response = await panel(client).get('/api/v1/statistics/insights').loginAs(member)

        response.assertStatus(403)
    })
})

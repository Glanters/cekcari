import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import testUtils from '@adonisjs/core/services/test_utils'
import limiter from '@adonisjs/limiter/services/main'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import { seo } from '#config/cekcari'
import type Domain from '#models/domain'
import Site from '#models/Site'
import { search } from '#tests/helpers'
import { attachTag, createDomain, createPage, softDelete } from '#tests/functional/search/fixtures'

async function statusOf(client: ApiClient, path: string): Promise<number> {
    const response = await search(client).get(path).redirects(0)

    return response.status()
}

async function textOf(client: ApiClient, path: string): Promise<string> {
    const response = await search(client).get(path)

    return response.text()
}

async function joinSite(site: Site, domains: Domain[]) {
    for (const domain of domains) {
        domain.siteId = site.id
        await domain.save()
    }
}

test.group('Direktori situs untuk mesin pencari', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())
    group.each.setup(() => limiter.clear(['memory']))

    test('halaman situs memuat semua alamat, halaman hasil crawl, topik, dan data terstruktur', async ({
        client,
        assert,
    }) => {
        const site = await Site.create({ name: 'Toko Bunga Mawar' })
        const main = await createDomain({
            host: 'mawar.test',
            url: 'https://mawar.test',
            title: 'Toko Bunga Mawar Jakarta',
            description: 'Karangan bunga segar dikirim hari yang sama.',
        })
        const mirror = await createDomain({ host: 'mawar2.test', url: 'https://mawar2.test' })
        await joinSite(site, [main, mirror])
        await createPage(main, { url: 'https://mawar.test/', title: 'Beranda Mawar', content: '' })
        await createPage(main, {
            url: 'https://mawar.test/papan-bunga',
            title: 'Papan Bunga Ucapan Selamat',
            content: '',
        })
        await attachTag(main, 'bunga')

        const response = await search(client).get('/situs/toko-bunga-mawar')

        response.assertStatus(200)
        const html = response.text()
        assert.include(
            html,
            '<title>Toko Bunga Mawar: Link Terbaru dan Alamat Situs — carikan.id</title>'
        )
        assert.include(html, '<meta name="robots" content="index, follow">')
        assert.include(
            html,
            '<link rel="canonical" href="https://cekcari.com/situs/toko-bunga-mawar">'
        )
        // Cuplikan dibuka dengan nama, jumlah alamat, dan tanggal pembaruan, lalu deskripsi pemilik dan topik.
        assert.match(
            html,
            /<meta name="description" content="Link terbaru Toko Bunga Mawar: 2 alamat terdaftar di carikan\.id, diperbarui \d{1,2} \S+ \d{4}\. Karangan bunga segar dikirim hari yang sama\. Topik: bunga\.">/
        )
        assert.include(
            html,
            'Link terbaru Toko Bunga Mawar: 2 alamat yang terdaftar di carikan.id.'
        )
        assert.match(html, /<h1[^>]*>Toko Bunga Mawar<\/h1>/)
        assert.include(html, 'href="https://mawar.test"')
        assert.include(html, 'href="https://mawar2.test"')
        assert.include(html, 'Papan Bunga Ucapan Selamat')
        // Beranda link sudah tampil sebagai alamat, jadi tidak diulang di daftar halaman.
        assert.notInclude(html, 'Beranda Mawar')
        assert.include(html, 'href="/topik/bunga"')
        assert.include(html, '"@type":"BreadcrumbList"')
        assert.include(html, '"item":"https://cekcari.com/situs"')
    })

    test('alamat cermin berbagi satu deskripsi yang hanya tampil sekali, semua alamatnya tetap ada', async ({
        client,
        assert,
    }) => {
        const site = await Site.create({ name: 'Cermin' })
        const mainText = 'Teks pembuka yang dipakai semua cermin.'
        const otherText = 'Teks kedua milik dua alamat lain.'
        const domains = []

        for (const [host, title, description] of [
            ['cermin1.test', 'Cermin Utama', mainText],
            ['cermin2.test', 'Cermin Utama', mainText],
            ['cermin3.test', 'Cermin Cadangan', mainText],
            ['cermin4.test', 'cermin4.test', otherText],
            ['cermin5.test', 'cermin5.test', otherText],
            ['cermin6.test', 'Cermin Tunggal', 'Teks ketiga.'],
        ]) {
            domains.push(await createDomain({ host, url: `https://${host}`, title, description }))
        }
        await joinSite(site, domains)
        await createPage(domains[0], {
            url: 'https://cermin1.test/promo',
            title: 'Promo Cermin',
            description: mainText,
            content: '',
        })

        const html = await textOf(client, '/situs/cermin')
        const body = html.slice(html.indexOf('<main'), html.indexOf('</main>'))
        const countOf = (text: string) => body.split(text).length - 1

        assert.equal(countOf(mainText), 1)
        assert.equal(countOf(otherText), 1)
        assert.equal(countOf('Teks ketiga.'), 1)
        assert.equal(countOf('Cermin Utama'), 1)
        // Judul yang berbeda tetap ditulis di baris alamatnya.
        assert.equal(countOf('Cermin Cadangan'), 1)
        assert.include(body, 'Promo Cermin')
        assert.match(body, /<h3[^>]*>Alamat lain Cermin<\/h3>/)

        for (const domain of domains) {
            assert.equal(countOf(`href="${domain.url}"`), 1)
        }
    })

    test('link tanpa situs punya halaman per host, dan alamat lain dialihkan ke alamat bakunya', async ({
        client,
        assert,
    }) => {
        await createDomain({
            host: 'resep.test',
            url: 'https://resep.test',
            title: 'Resep Nusantara',
        })
        const grouped = await createDomain({ host: 'merek.test', url: 'https://merek.test' })
        await joinSite(await Site.create({ name: 'Merek Kita' }), [grouped])

        const hostPage = await search(client).get('/situs/resep.test')
        hostPage.assertStatus(200)
        assert.include(hostPage.text(), '<title>resep.test: Resep Nusantara — carikan.id</title>')

        const upperCase = await search(client).get('/situs/RESEP.test').redirects(0)
        upperCase.assertStatus(301)
        upperCase.assertHeader('location', '/situs/resep.test')

        // Host yang link-nya sudah masuk situs dialihkan ke halaman situs itu.
        const moved = await search(client).get('/situs/merek.test').redirects(0)
        moved.assertStatus(301)
        moved.assertHeader('location', '/situs/merek-kita')
    })

    test('link di layanan bersama seperti linklist.bio mendapat halaman per merek', async ({
        client,
        assert,
    }) => {
        await createDomain({
            host: 'linklist.bio',
            url: 'https://linklist.bio/DanaToto',
            title: 'DANATOTO – Bandar Togel Online Terpercaya',
        })
        await createDomain({
            host: 'linklist.bio',
            url: 'https://linklist.bio/lunatogel',
            title: 'LUNATOGEL',
        })

        const dana = await search(client).get('/situs/linklist.bio/danatoto')
        dana.assertStatus(200)
        assert.match(dana.text(), /<h1[^>]*>DANATOTO<\/h1>/)
        assert.include(
            dana.text(),
            '<title>DANATOTO: Link Terbaru dan Alamat Situs — carikan.id</title>'
        )
        assert.include(
            dana.text(),
            '<link rel="canonical" href="https://cekcari.com/situs/linklist.bio/danatoto">'
        )
        assert.notInclude(dana.text(), 'LUNATOGEL')

        const luna = await search(client).get('/situs/linklist.bio/lunatogel')
        luna.assertStatus(200)
        assert.match(luna.text(), /<h1[^>]*>LUNATOGEL<\/h1>/)

        // Host bersama tidak lagi punya satu halaman gabungan berisi banyak merek.
        assert.equal(await statusOf(client, '/situs/linklist.bio'), 404)

        const upperCase = await search(client).get('/situs/linklist.bio/DanaToto').redirects(0)
        upperCase.assertStatus(301)
        upperCase.assertHeader('location', '/situs/linklist.bio/danatoto')

        const directory = await textOf(client, '/situs')
        assert.include(directory, 'href="/situs/linklist.bio/danatoto"')
        assert.include(directory, 'href="/situs/linklist.bio/lunatogel"')
    })

    test('link tanpa situs ikut ke situs mereknya bila pemiliknya member situs itu', async ({
        client,
        assert,
    }) => {
        const loose = await createDomain({
            host: 'linklist.bio',
            url: 'https://linklist.bio/hokijitu',
            title: 'HOKIJITU - Link Login Resmi',
        })
        const site = await Site.create({ name: 'HOKIJITU' })
        await site.related('members').attach([loose.userId])

        const sitePage = await search(client).get('/situs/hokijitu')
        sitePage.assertStatus(200)
        assert.include(sitePage.text(), 'href="https://linklist.bio/hokijitu"')

        const moved = await search(client).get('/situs/linklist.bio/hokijitu').redirects(0)
        moved.assertStatus(301)
        moved.assertHeader('location', '/situs/hokijitu')
    })

    test('nama lain situs hanya memuat host mereknya, dan tag login/daftar ikut ke judul', async ({
        client,
        assert,
    }) => {
        const site = await Site.create({ name: 'MEREKKU' })
        const first = await createDomain({ host: 'merekku1.test', url: 'https://merekku1.test' })
        const second = await createDomain({ host: 'merekku2.test', url: 'https://merekku2.test' })
        const shared = await createDomain({
            host: 'linklist.bio',
            url: 'https://linklist.bio/merekku',
        })
        await joinSite(site, [first, second, shared])
        await attachTag(first, 'login merekku')
        await attachTag(first, 'daftar merekku')

        const html = await textOf(client, '/situs/merekku')

        assert.include(html, '"alternateName":["merekku1.test","merekku2.test"]')
        assert.include(html, '<title>MEREKKU: Link Login &amp; Daftar Terbaru — carikan.id</title>')
    })

    test('kata kunci pencarian yang memuat nama merek tampil sebagai pencarian populer', async ({
        client,
        assert,
    }) => {
        const site = await Site.create({ name: 'DINGDONGTOGEL' })
        const domain = await createDomain({
            host: 'dingdong88.test',
            url: 'https://dingdong88.test',
        })
        await joinSite(site, [domain])
        await attachTag(domain, 'togel online')

        const today = DateTime.now().setZone('Asia/Jakarta')
        const recordSearch = (keyword: string, searches: number, daysAgo = 0) =>
            db.table('search_keyword_stats').insert({
                keyword,
                searched_on: today.minus({ days: daysAgo }).toISODate(),
                searches,
                unmatched_searches: 0,
                created_at: today.toSQL(),
                updated_at: today.toSQL(),
            })

        await recordSearch('dingdongtogel login', 7)
        await recordSearch('ding dong togel', 4)
        await recordSearch('link ding dong togel', 3)
        // Salah ketik di ujung kata kunci tidak ikut tampil sebagai nama lain.
        await recordSearch('ding dong togel\\', 2)
        await recordSearch('dingdongtogel\\', 2)
        await recordSearch('dingdong88 alternatif', 2)
        // Hanya sekali dicari, terlalu lama, atau tidak memuat nama merek: tidak ditampilkan.
        await recordSearch('dingdongtogel rahasia', 1)
        await recordSearch('dingdongtogel lama', 9, 120)
        await recordSearch('resep rendang', 50)

        const html = await textOf(client, '/situs/dingdongtogel')

        assert.include(html, 'Pencarian populer tentang DINGDONGTOGEL')
        assert.include(html, 'href="/cari?q=dingdongtogel%20login"')
        assert.include(html, '>link ding dong togel</a>')
        assert.include(html, '>dingdong88 alternatif</a>')
        assert.isBelow(html.indexOf('dingdongtogel login'), html.indexOf('link ding dong togel'))
        assert.notInclude(html, 'dingdongtogel rahasia')
        assert.notInclude(html, 'dingdongtogel lama')
        assert.notInclude(html, 'resep rendang')
        assert.include(
            html,
            '"keywords":"togel online, dingdongtogel login, ding dong togel, link ding dong togel'
        )

        // Kata kunci itu juga dipakai di judul, kalimat pembuka, dan nama lain di data terstruktur.
        assert.include(
            html,
            '<title>DINGDONGTOGEL (ding dong togel): Link Login Terbaru — carikan.id</title>'
        )
        assert.include(html, 'Link terbaru DINGDONGTOGEL, juga dicari sebagai “ding dong togel”')
        assert.include(html, '"alternateName":["ding dong togel"]')
        assert.notInclude(html, 'togel\\')
        assert.equal(html.split('>ding dong togel</a>').length - 1, 1)

        // Judul yang terlalu panjang melepas nama lain lebih dulu, bukan memotong maksud pencariannya.
        await recordSearch('daftar dingdongtogel', 2)
        assert.include(
            await textOf(client, '/situs/dingdongtogel'),
            '<title>DINGDONGTOGEL: Link Login &amp; Daftar Terbaru — carikan.id</title>'
        )
    })

    test('halaman topik menautkan semua topik dan topik terkaitnya', async ({ client, assert }) => {
        const first = await createDomain({ host: 'teh-a.test', url: 'https://teh-a.test' })
        const second = await createDomain({ host: 'teh-b.test', url: 'https://teh-b.test' })
        const teh = await attachTag(first, 'teh')
        await second.related('tags').attach([teh.id])
        await attachTag(first, 'minuman')

        const topics = await search(client).get('/topik')
        topics.assertStatus(200)
        assert.include(topics.text(), '<link rel="canonical" href="https://cekcari.com/topik">')
        assert.include(topics.text(), 'href="/topik/teh"')
        assert.include(topics.text(), 'href="/topik/minuman"')

        const topic = await textOf(client, '/topik/teh')
        assert.include(topic, 'Topik terkait')
        assert.include(topic, 'href="/topik/minuman"')
        assert.include(topic, '"item":"https://cekcari.com/topik"')

        assert.include(
            await textOf(client, '/sitemaps/halaman.xml'),
            '<loc>https://cekcari.com/topik</loc>'
        )
    })

    test('link yang dihapus atau diblokir Nawala tidak punya halaman dan tidak masuk sitemap', async ({
        client,
        assert,
    }) => {
        const deleted = await createDomain({ host: 'lama.test', url: 'https://lama.test' })
        await softDelete(deleted)
        await createDomain({
            host: 'blokir.test',
            url: 'https://blokir.test',
            nawalaStatus: 'blocked',
        })
        await createDomain({ host: 'aktif.test', url: 'https://aktif.test' })

        assert.equal(await statusOf(client, '/situs/lama.test'), 404)
        assert.equal(await statusOf(client, '/situs/blokir.test'), 404)
        assert.equal(await statusOf(client, '/situs/tidak-ada'), 404)

        const sitemap = await search(client).get('/sitemaps/situs-1.xml')
        sitemap.assertStatus(200)
        assert.include(sitemap.text(), '<loc>https://cekcari.com/situs/aktif.test</loc>')
        assert.notInclude(sitemap.text(), 'lama.test')
        assert.notInclude(sitemap.text(), 'blokir.test')

        const directory = await search(client).get('/situs')
        assert.include(directory.text(), 'href="/situs/aktif.test"')
        assert.notInclude(directory.text(), 'blokir.test')
    })

    test('direktori urut abjad, bisa dirayapi tanpa JavaScript, dan nomor halaman tidak sah dijawab 404', async ({
        client,
        assert,
    }) => {
        await createDomain({ host: 'zebra.test', url: 'https://zebra.test' })
        await createDomain({ host: 'apel.test', url: 'https://apel.test' })

        const response = await search(client).get('/situs')
        response.assertStatus(200)
        const html = response.text()
        assert.include(html, '<title>Daftar situs dan link terbaru A–Z — carikan.id</title>')
        assert.include(html, '<link rel="canonical" href="https://cekcari.com/situs">')
        assert.isBelow(html.indexOf('/situs/apel.test'), html.indexOf('/situs/zebra.test'))
        assert.include(html, '<form action="/cari" method="get" role="search"')

        assert.equal(await statusOf(client, '/situs?halaman=2'), 404)
        assert.equal(await statusOf(client, '/situs?halaman=abc'), 404)
    })

    test('halaman topik hanya diindeks bila berisi cukup situs', async ({ client, assert }) => {
        const first = await createDomain({ host: 'kopi-a.test', url: 'https://kopi-a.test' })
        const kopi = await attachTag(first, 'kopi')

        const thin = await search(client).get('/topik/kopi')
        thin.assertStatus(200)
        assert.include(thin.text(), '<meta name="robots" content="noindex, follow">')
        assert.notInclude(await textOf(client, '/sitemaps/topik.xml'), '/topik/kopi')

        const second = await createDomain({ host: 'kopi-b.test', url: 'https://kopi-b.test' })
        await second.related('tags').attach([kopi.id])

        const indexed = await search(client).get('/topik/kopi')
        assert.include(indexed.text(), '<meta name="robots" content="index, follow">')
        assert.include(
            indexed.text(),
            '<title>Daftar situs kopi: 2 situs dan link terbaru — carikan.id</title>'
        )
        assert.include(indexed.text(), 'Daftar situs kopi')
        assert.include(indexed.text(), 'href="/situs/kopi-a.test"')
        assert.include(indexed.text(), 'href="/situs/kopi-b.test"')
        assert.include(
            await textOf(client, '/sitemaps/topik.xml'),
            '<loc>https://cekcari.com/topik/kopi</loc>'
        )
        assert.include(
            await textOf(client, '/sitemap.xml'),
            '<loc>https://cekcari.com/sitemaps/topik.xml</loc>'
        )

        assert.equal(await statusOf(client, '/topik/tidak-ada'), 404)
    })

    test('topik yang namanya diawali "situs" tidak menulis kata itu dua kali', async ({
        client,
        assert,
    }) => {
        const first = await createDomain({ host: 'resmi-a.test', url: 'https://resmi-a.test' })
        const second = await createDomain({ host: 'resmi-b.test', url: 'https://resmi-b.test' })
        const tag = await attachTag(first, 'situs terpercaya')
        await second.related('tags').attach([tag.id])

        const html = await textOf(client, `/topik/${tag.slug}`)

        assert.include(
            html,
            '<title>Daftar situs terpercaya: 2 situs dan link terbaru — carikan.id</title>'
        )
        assert.notInclude(html, 'situs situs')
    })

    test('teks dari database di-escape di HTML maupun di data terstruktur', async ({
        client,
        assert,
    }) => {
        await createDomain({
            host: 'nakal.test',
            url: 'https://nakal.test',
            title: '</script><script>alert(1)</script>',
            description: '<img src=x onerror=alert(1)>',
        })

        const html = await textOf(client, '/situs/nakal.test')

        assert.notInclude(html, '<script>alert(1)</script>')
        assert.notInclude(html, '<img src=x')
        assert.include(html, '"description":"\\u003Cimg src=x onerror=alert(1)\\u003E"')
    })

    test('sitemap mencantumkan tanggal perubahan terakhir setiap situs', async ({
        client,
        assert,
    }) => {
        const domain = await createDomain({ host: 'tanggal.test', url: 'https://tanggal.test' })
        domain.lastCrawledAt = DateTime.fromISO('2030-01-15T10:00:00Z')
        await domain.save()

        const sitemap = await search(client).get('/sitemaps/situs-1.xml')

        assert.include(sitemap.text(), '<lastmod>2030-01-15</lastmod>')
    })
})

test.group('Direktori situs: alamat utama di Google', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())
    group.each.setup(() => {
        seo.canonicalUrl = 'https://carikan.id'

        return () => {
            seo.canonicalUrl = null
        }
    })

    test('canonical, robots.txt, dan sitemap menunjuk SEO_CANONICAL_URL', async ({
        client,
        assert,
    }) => {
        await createDomain({ host: 'utama.test', url: 'https://utama.test' })

        const home = await search(client).get('/')
        assert.include(home.text(), '<link rel="canonical" href="https://carikan.id/">')

        const profile = await search(client).get('/situs/utama.test')
        assert.include(
            profile.text(),
            '<link rel="canonical" href="https://carikan.id/situs/utama.test">'
        )
        // Tautan di dalam halaman tetap relatif: pengunjung tidak dipindah ke domain lain.
        assert.include(profile.text(), 'href="/situs"')

        const robots = await search(client).get('/robots.txt')
        assert.include(robots.text(), 'Sitemap: https://carikan.id/sitemap.xml')

        const sitemap = await search(client).get('/sitemaps/situs-1.xml')
        assert.include(sitemap.text(), '<loc>https://carikan.id/situs/utama.test</loc>')
    })
})

test.group('Direktori situs: server uji', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())
    group.each.setup(() => {
        seo.isIndexingAllowed = false

        return () => {
            seo.isIndexingAllowed = true
        }
    })

    test('halaman direktori dan situs tidak diindeks', async ({ client, assert }) => {
        await createDomain({ host: 'uji.test', url: 'https://uji.test' })

        for (const path of ['/situs', '/situs/uji.test']) {
            const response = await search(client).get(path)

            response.assertStatus(200)
            response.assertHeader('x-robots-tag', 'noindex, nofollow')
            assert.include(response.text(), '<meta name="robots" content="noindex, nofollow">')
            assert.notInclude(response.text(), 'rel="canonical"')
        }
    })
})

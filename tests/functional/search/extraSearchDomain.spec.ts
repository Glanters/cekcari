import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import limiter from '@adonisjs/limiter/services/main'
import { domains, seo } from '#config/cekcari'
import { isSearchHost, searchUrlOf } from '#support/searchDomains'
import { panel, search, searchExtra } from '#tests/helpers'

const HAS_EXTRA_DOMAIN = domains.extraSearch.length > 0
const SKIP_REASON =
    'Isi SEARCH_EXTRA_DOMAINS di .env.test (mis. cari.localhost) untuk menjalankan test ini.'

test.group('Domain pencarian: alamat per domain', () => {
    test('domain utama memakai SEARCH_URL dan host asing tidak dianggap domain pencarian', ({
        assert,
    }) => {
        assert.equal(searchUrlOf(domains.search), seo.searchUrl)
        assert.equal(searchUrlOf('domain-lain.test'), seo.searchUrl)
        assert.isTrue(isSearchHost(domains.search))
        assert.isTrue(isSearchHost(domains.search.toUpperCase()))
        assert.isFalse(isSearchHost(domains.panel))
        assert.isFalse(isSearchHost('domain-lain.test'))
    })

    test('domain tambahan memakai alamatnya sendiri dengan skema dari SEARCH_URL', ({ assert }) => {
        const [extra] = domains.extraSearch

        assert.equal(searchUrlOf(extra), `${new URL(seo.searchUrl).protocol}//${extra}`)
        assert.isTrue(isSearchHost(extra))
    }).skip(!HAS_EXTRA_DOMAIN, SKIP_REASON)
})

test.group('Domain pencarian tambahan', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())
    group.each.setup(() => limiter.clear(['memory']))

    test('beranda memakai canonical dan data terstruktur dari domain itu sendiri', async ({
        client,
        assert,
    }) => {
        const [extra] = domains.extraSearch
        const baseUrl = searchUrlOf(extra)

        const response = await searchExtra(client).get('/')

        response.assertStatus(200)
        const html = response.text()
        assert.include(html, `<link rel="canonical" href="${baseUrl}/">`)
        assert.include(html, `"@type":"WebSite","name":"carikan.id","url":"${baseUrl}/"`)
        assert.include(html, `<meta property="og:image" content="${baseUrl}${seo.imagePath}">`)
        assert.notInclude(html, `href="${seo.searchUrl}/"`)
    }).skip(!HAS_EXTRA_DOMAIN, SKIP_REASON)

    test('robots.txt dan sitemap.xml menunjuk alamat domain tambahan', async ({
        client,
        assert,
    }) => {
        const baseUrl = searchUrlOf(domains.extraSearch[0])

        const robots = await searchExtra(client).get('/robots.txt')
        const sitemap = await searchExtra(client).get('/sitemaps/halaman.xml')

        robots.assertStatus(200)
        assert.include(robots.text(), `Sitemap: ${baseUrl}/sitemap.xml`)
        sitemap.assertStatus(200)
        assert.include(sitemap.text(), `<loc>${baseUrl}/</loc>`)
        assert.notInclude(sitemap.text(), seo.searchUrl)
    }).skip(!HAS_EXTRA_DOMAIN || !seo.isIndexingAllowed, SKIP_REASON)

    test('api pencarian dan pencatat kunjungan berjalan, tanpa api panel dan tanpa cookie sesi', async ({
        client,
        assert,
    }) => {
        const results = await searchExtra(client).get('/api/v1/search-results?q=kopi')
        const ownerApi = await searchExtra(client).get('/api/v1/domains')
        const home = await searchExtra(client).get('/')

        results.assertStatus(200)
        ownerApi.assertStatus(404)
        assert.isUndefined(home.headers()['set-cookie'])
    }).skip(!HAS_EXTRA_DOMAIN, SKIP_REASON)

    test('halaman yang tidak ada dijawab 404, sama seperti domain utama', async ({ client }) => {
        const extra = await searchExtra(client).get('/halaman-tidak-ada')
        const main = await search(client).get('/halaman-tidak-ada')

        extra.assertStatus(404)
        main.assertStatus(404)
    }).skip(!HAS_EXTRA_DOMAIN, SKIP_REASON)

    test('panel tetap satu: domain tambahan tidak menyajikan panel dan panel tidak menyajikan pencarian', async ({
        client,
        assert,
    }) => {
        const panelOnExtra = await searchExtra(client).get('/masuk')
        const searchOnPanel = await panel(client).get('/api/v1/search-results?q=kopi')

        assert.notInclude(panelOnExtra.text(), 'resources/js/panel.js')
        searchOnPanel.assertStatus(404)
    }).skip(!HAS_EXTRA_DOMAIN, SKIP_REASON)
})

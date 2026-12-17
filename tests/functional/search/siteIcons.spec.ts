import { test } from '@japa/runner'
import limiter from '@adonisjs/limiter/services/main'
import redis from '@adonisjs/redis/services/main'
import { search } from '#tests/helpers'
import {
    PNG_BYTES,
    fakeDns,
    fakeRemoteSites,
    htmlPage,
    restoreRemoteFakes,
} from '#tests/fakes/remoteSites'

const HOSTS = ['www.ikonberita.test', 'tanpaikon.test']

test.group('Ikon situs untuk hasil web', (group) => {
    group.each.setup(async () => {
        await limiter.clear(['memory'])
        await redis.del(...HOSTS.map((host) => `site-icons:v1:${host}`))
        fakeDns()

        return () => restoreRemoteFakes()
    })

    test('mengalihkan ke favicon situs dan menyimpannya untuk permintaan berikutnya', async ({
        client,
        assert,
    }) => {
        const sites = fakeRemoteSites({
            'https://www.ikonberita.test/': htmlPage(
                '<html><head><link rel="icon" href="/aset/ikon.png"></head><body>Berita</body></html>'
            ),
            'https://www.ikonberita.test/aset/ikon.png': {
                status: 200,
                body: PNG_BYTES,
                contentType: 'image/png',
            },
        })

        const response = await search(client)
            .get('/api/v1/site-icons/www.ikonberita.test')
            .redirects(0)

        response.assertStatus(302)
        assert.equal(response.header('location'), 'https://www.ikonberita.test/aset/ikon.png')
        assert.include(response.header('cache-control'), 'max-age=')

        const sentBefore = sites.sentUrls.length
        const cached = await search(client)
            .get('/api/v1/site-icons/WWW.IKONBERITA.TEST')
            .redirects(0)
        cached.assertStatus(302)
        assert.lengthOf(sites.sentUrls, sentBefore)
    })

    test('404 bila situs tidak punya ikon, sehingga halaman memakai huruf pengganti', async ({
        client,
    }) => {
        fakeRemoteSites({
            'https://tanpaikon.test/': htmlPage(
                '<html><head></head><body>Tanpa ikon</body></html>'
            ),
            'https://tanpaikon.test/favicon.ico': { status: 404 },
        })

        const response = await search(client).get('/api/v1/site-icons/tanpaikon.test').redirects(0)

        response.assertStatus(404)
        response.assertBodyContains({ success: false })
    })

    test('menolak alamat yang bukan nama situs', async ({ client }) => {
        fakeRemoteSites({})

        for (const host of ['127.0.0.1', 'localhost', 'bukan_situs.test']) {
            const response = await search(client).get(`/api/v1/site-icons/${host}`).redirects(0)
            response.assertStatus(422)
        }
    })
})

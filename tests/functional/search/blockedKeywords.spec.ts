import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import BlockedKeyword from '#models/BlockedKeyword'
import NawalaChecker from '#services/NawalaChecker'
import WebSearcher from '#services/WebSearcher'
import { search } from '#tests/helpers'
import { createDomain } from '#tests/functional/search/fixtures'
import {
    PanelBrowser,
    createSuperadmin,
    createUser,
    fakeAccountCenter,
    resetLimiters,
    restoreAccountCenter,
} from '#tests/functional/auth/authHelpers'

// Menghitung permintaan ke OpenSERP, supaya terbukti kata blokir tidak pernah dikirim ke sana.
function fakeWebSearcher() {
    const calls = { count: 0 }

    app.container.swap(
        WebSearcher,
        () =>
            new WebSearcher(
                {
                    baseUrl: 'http://127.0.0.1:7000',
                    engines: 'duckduckgo',
                    timeoutMs: 1000,
                    cacheSeconds: 60,
                },
                async () => {
                    calls.count++

                    return {
                        status: 200,
                        body: {
                            results: [
                                {
                                    type: 'organic',
                                    title: 'Hasil Luar',
                                    url: 'https://luar.example.com',
                                    snippet: 'Hasil web',
                                },
                            ],
                        },
                    }
                },
                { get: async () => null, set: async () => {} },
                new NawalaChecker({ apiUrl: '', apiKey: '', timeoutMs: 1000 })
            )
    )

    return calls
}

async function blockKeyword(phrase: string) {
    const admin = await createSuperadmin()

    return BlockedKeyword.create({ phrase, createdBy: admin.id, updatedBy: admin.id })
}

test.group('Kata blokir', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())
    group.each.setup(async () => {
        fakeAccountCenter()
        await resetLimiters()

        return () => {
            restoreAccountCenter()
            app.container.restore(WebSearcher)
        }
    })

    test('superadmin menambah, mencari, dan menghapus kata blokir', async ({ client, assert }) => {
        const browser = new PanelBrowser(client).actingAs(await createSuperadmin())

        const created = await browser.post('/api/v1/blocked-keywords', {
            phrase: '  Mawar   TOTO ',
        })
        created.assertStatus(201)
        created.assertBodyContains({ success: true, data: { phrase: 'mawar toto' } })
        await browser.post('/api/v1/blocked-keywords', { phrase: 'slot gacor' })

        const filtered = await browser.get('/api/v1/blocked-keywords?q=toto')
        filtered.assertStatus(200)
        assert.deepEqual(
            filtered.body().data.items.map((item: { phrase: string }) => item.phrase),
            ['mawar toto']
        )

        const deleted = await browser.delete(`/api/v1/blocked-keywords/${created.body().data.id}`)
        deleted.assertStatus(200)
        assert.isNull(await BlockedKeyword.findBy('phrase', 'mawar toto'))
    })

    test('menolak kata yang sudah ada atau terlalu pendek', async ({ client }) => {
        await blockKeyword('toto')
        const browser = new PanelBrowser(client).actingAs(await createSuperadmin())

        const duplicate = await browser.post('/api/v1/blocked-keywords', { phrase: 'TOTO' })
        duplicate.assertStatus(422)
        duplicate.assertBodyContains({ errors: { phrase: ['Kata ini sudah ada di daftar.'] } })

        const tooShort = await browser.post('/api/v1/blocked-keywords', { phrase: 't-o' })
        tooShort.assertStatus(422)
        tooShort.assertBodyContains({ success: false })
    })

    test('member tidak boleh mengelola kata blokir', async ({ client }) => {
        const browser = new PanelBrowser(client).actingAs(await createUser())

        const listing = await browser.get('/api/v1/blocked-keywords')
        listing.assertStatus(403)

        const creation = await browser.post('/api/v1/blocked-keywords', { phrase: 'toto' })
        creation.assertStatus(403)
    })

    test('pencarian yang memuat kata blokir tidak memakai hasil web, dengan atau tanpa spasi', async ({
        client,
        assert,
    }) => {
        await blockKeyword('toto')
        await createDomain({ title: 'DANATOTO Bandar', host: 'danatoto.test' })
        const calls = fakeWebSearcher()

        for (const keyword of ['toto', 'mawar%20toto', 'to%20to', 'TO-TO', 'danatoto']) {
            const results = await search(client).get(`/api/v1/search-results?q=${keyword}`)
            results.assertStatus(200)
            assert.isFalse(results.body().data.allows_web_results, keyword)

            const web = await search(client).get(`/api/v1/web-results?q=${keyword}`)
            web.assertStatus(200)
            web.assertBodyContains({ data: { items: [], is_blocked: true } })
        }

        assert.equal(calls.count, 0)
    })

    test('pencarian lain tetap boleh memakai hasil web', async ({ client, assert }) => {
        await blockKeyword('toto')
        const calls = fakeWebSearcher()

        const results = await search(client).get('/api/v1/search-results?q=youtube')
        assert.isTrue(results.body().data.allows_web_results)

        const web = await search(client).get('/api/v1/web-results?q=youtube')
        web.assertBodyContains({ data: { is_blocked: false, items: [{ title: 'Hasil Luar' }] } })
        assert.equal(calls.count, 1)
    })
})

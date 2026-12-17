import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import limiter from '@adonisjs/limiter/services/main'
import { search } from '#tests/helpers'
import NawalaChecker from '#services/NawalaChecker'
import WebSearcher from '#services/WebSearcher'

function fakeWebSearcher(baseUrl: string) {
    const entries = new Map<string, string>()

    app.container.swap(
        WebSearcher,
        () =>
            new WebSearcher(
                { baseUrl, engines: 'duckduckgo', timeoutMs: 1000, cacheSeconds: 60 },
                async () => ({
                    status: 200,
                    body: {
                        results: [
                            {
                                type: 'organic',
                                title: 'Kopi Luar',
                                url: 'https://kopiluar.example.com',
                                snippet: 'Toko kopi',
                            },
                        ],
                    },
                }),
                {
                    get: async (key) => entries.get(key) ?? null,
                    set: async (key, value) => {
                        entries.set(key, value)
                    },
                },
                new NawalaChecker({ apiUrl: '', apiKey: '', timeoutMs: 1000 })
            )
    )
}

test.group('API hasil web luar', (group) => {
    group.each.setup(() => limiter.clear(['memory']))
    group.each.setup(() => () => app.container.restore(WebSearcher))

    test('mengembalikan hasil web dengan penanda sorotan carikan.id', async ({ client }) => {
        fakeWebSearcher('http://127.0.0.1:7000')

        const response = await search(client).get('/api/v1/web-results?q=kopi')

        response.assertStatus(200)
        response.assertBodyContains({
            success: true,
            data: {
                is_available: true,
                highlight: { start: '⟦', end: '⟧' },
                items: [
                    {
                        title: 'Kopi Luar',
                        url: 'https://kopiluar.example.com/',
                        host: 'kopiluar.example.com',
                        description: 'Toko ⟦kopi⟧',
                        logo_url: '/api/v1/site-icons/kopiluar.example.com',
                    },
                ],
            },
        })
    })

    test('fitur mati bila alamat OpenSERP kosong', async ({ client }) => {
        fakeWebSearcher('')

        const response = await search(client).get('/api/v1/web-results?q=kopi')

        response.assertStatus(200)
        response.assertBodyContains({ data: { is_available: false, items: [] } })
    })

    test('kata kunci kosong ditolak', async ({ client }) => {
        fakeWebSearcher('http://127.0.0.1:7000')

        const response = await search(client).get('/api/v1/web-results?q=%20')

        response.assertStatus(422)
        response.assertBodyContains({ success: false })
    })

    test('dibatasi 20 permintaan per menit per IP', async ({ client }) => {
        fakeWebSearcher('http://127.0.0.1:7000')

        for (let attempt = 0; attempt < 20; attempt++) {
            const allowed = await search(client).get('/api/v1/web-results?q=kopi')
            allowed.assertStatus(200)
        }

        const blocked = await search(client).get('/api/v1/web-results?q=kopi')
        blocked.assertStatus(429)
    })
})

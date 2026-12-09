import { test } from '@japa/runner'
import NawalaChecker from '#services/NawalaChecker'
import { HIGHLIGHT_END, HIGHLIGHT_START } from '#services/SearchService'
import WebSearcher, {
    type WebResultCache,
    type WebSearchRequest,
    type WebSearchSettings,
    type WebSearchTransport,
} from '#services/WebSearcher'

const SETTINGS: WebSearchSettings = {
    baseUrl: 'http://127.0.0.1:7000/',
    engines: 'duckduckgo,bing',
    timeoutMs: 1000,
    cacheSeconds: 60,
}

// Nawala tidak dikonfigurasi: tidak ada host yang dibuang.
const NO_NAWALA = new NawalaChecker({ apiUrl: '', apiKey: '', timeoutMs: 1000 })

function memoryCache(): WebResultCache & { entries: Map<string, string> } {
    const entries = new Map<string, string>()

    return {
        entries,
        get: async (key) => entries.get(key) ?? null,
        set: async (key, value) => {
            entries.set(key, value)
        },
    }
}

function openSerpAnswer(results: unknown[]): WebSearchTransport {
    return async () => ({ status: 200, body: { query: { text: 'x' }, meta: {}, results } })
}

const start = HIGHLIGHT_START
const end = HIGHLIGHT_END

test.group('WebSearcher', () => {
    test('mati bila alamat OpenSERP kosong dan tidak menghubungi layanan', async ({ assert }) => {
        const requests: WebSearchRequest[] = []
        const searcher = new WebSearcher(
            { ...SETTINGS, baseUrl: '' },
            async (request) => {
                requests.push(request)

                return { status: 200, body: {} }
            },
            memoryCache(),
            NO_NAWALA
        )

        assert.deepEqual(await searcher.search('kopi'), { isAvailable: false, results: [] })
        assert.lengthOf(requests, 0)
    })

    test('meminta /mega/search dengan mesin dari pengaturan', async ({ assert }) => {
        const requests: WebSearchRequest[] = []
        const searcher = new WebSearcher(
            SETTINGS,
            async (request) => {
                requests.push(request)

                return openSerpAnswer([])(request)
            },
            memoryCache(),
            NO_NAWALA
        )

        await searcher.search('  Kopi   Susu ')

        assert.deepEqual(requests, [
            {
                url: 'http://127.0.0.1:7000/mega/search',
                query: 'kopi susu',
                engines: 'duckduckgo,bing',
                timeoutMs: 1000,
            },
        ])
    })

    test('hanya hasil biasa yang ditampilkan, kata kunci disorot, alamat ganda dibuang', async ({
        assert,
    }) => {
        const searcher = new WebSearcher(
            SETTINGS,
            openSerpAnswer([
                {
                    type: 'organic',
                    title: `Kopi ${start}Susu${end}  Nusantara`,
                    url: 'https://Kopi.Example.com/menu?a=1',
                    snippet: 'Jual Kopi susu dan kopiah; KOPI pilihan.',
                },
                { type: 'ad', title: 'Iklan kopi', url: 'https://iklan.example.com' },
                { type: 'organic', title: 'Ganda', url: 'https://kopi.example.com/menu?a=1' },
                { type: 'organic', title: 'Skema berbahaya', url: 'javascript:alert(1)' },
                { type: 'organic', title: '   ', url: 'https://kosong.example.com' },
                { type: 'organic', title: 'Tanpa alamat' },
            ]),
            memoryCache(),
            NO_NAWALA
        )

        const outcome = await searcher.search('kopi susu')

        assert.isTrue(outcome.isAvailable)
        assert.deepEqual(outcome.results, [
            {
                title: 'Kopi Susu Nusantara',
                url: 'https://kopi.example.com/menu?a=1',
                host: 'kopi.example.com',
                description: `Jual ${start}Kopi${end} ${start}susu${end} dan kopiah; ${start}KOPI${end} pilihan.`,
            },
        ])
    })

    test('tanggal yang menempel di depan cuplikan dibuang', async ({ assert }) => {
        const snippets = [
            'Mar 28, 2025Selain rendang, ada gulai.',
            '1 day agoHarga emas naik.',
            'TodayInformasi harga terbaru.',
            '28 Mei 2026 — Resep baru.',
            '3 hari lalu Resep baru.',
            'Today we cook rendang.',
            'Kemarin sore hujan.',
        ]
        const searcher = new WebSearcher(
            SETTINGS,
            openSerpAnswer(
                snippets.map((snippet, index) => ({
                    title: `Hasil ${index}`,
                    url: `https://hasil-${index}.example.com`,
                    snippet,
                }))
            ),
            memoryCache(),
            NO_NAWALA
        )

        const outcome = await searcher.search('zzz')

        assert.deepEqual(
            outcome.results.map((result) => result.description),
            [
                'Selain rendang, ada gulai.',
                'Harga emas naik.',
                'Informasi harga terbaru.',
                'Resep baru.',
                'Resep baru.',
                'Today we cook rendang.',
                'Kemarin sore hujan.',
            ]
        )
    })

    test('kata kunci yang sama memakai hasil tersimpan', async ({ assert }) => {
        let requestCount = 0
        const cache = memoryCache()
        const searcher = new WebSearcher(
            SETTINGS,
            async (request) => {
                requestCount++

                return openSerpAnswer([{ title: 'Kopi', url: 'https://kopi.example.com' }])(request)
            },
            cache,
            NO_NAWALA
        )

        await searcher.search('Kopi')
        const second = await searcher.search('kopi')

        assert.equal(requestCount, 1)
        assert.lengthOf(second.results, 1)
    })

    test('membuang situs yang terdaftar di Nawala', async ({ assert }) => {
        const nawala = new NawalaChecker(
            { apiUrl: 'https://api.contoh.test/status', apiKey: 'kunci-uji', timeoutMs: 1000 },
            async () => ({
                status: 200,
                body: {
                    success: true,
                    data: [
                        { domain: 'judi.example.com', onChange: true },
                        { domain: 'kopi.example.com', onChange: false },
                    ],
                },
            })
        )
        const searcher = new WebSearcher(
            SETTINGS,
            openSerpAnswer([
                { title: 'Judi', url: 'https://judi.example.com' },
                { title: 'Kopi', url: 'https://kopi.example.com' },
            ]),
            memoryCache(),
            nawala
        )

        const outcome = await searcher.search('kopi')

        assert.deepEqual(
            outcome.results.map((result) => result.host),
            ['kopi.example.com']
        )
    })

    test('layanan gagal: hasil kosong dan tidak disimpan ({$self})')
        .with(['CAPTCHA 429', 'semua mesin gagal 502', 'jawaban aneh', 'jaringan putus'])
        .run(async ({ assert }, scenario) => {
            const cache = memoryCache()
            const transport: WebSearchTransport = async () => {
                if (scenario === 'jaringan putus') {
                    throw new Error('ECONNREFUSED')
                }

                if (scenario === 'CAPTCHA 429') {
                    return { status: 429, body: { error: 'captcha_detected', code: 429 } }
                }

                return scenario === 'semua mesin gagal 502'
                    ? { status: 502, body: { error: 'engine_internal', code: 502 } }
                    : { status: 200, body: 'bukan json' }
            }
            const searcher = new WebSearcher(SETTINGS, transport, cache, NO_NAWALA)

            assert.deepEqual(await searcher.search('kopi'), { isAvailable: true, results: [] })
            assert.equal(cache.entries.size, 0)
        })

    test('simpanan yang gagal dibaca tidak menggagalkan pencarian', async ({ assert }) => {
        const searcher = new WebSearcher(
            SETTINGS,
            openSerpAnswer([{ title: 'Kopi', url: 'https://kopi.example.com' }]),
            {
                get: async () => {
                    throw new Error('Redis mati')
                },
                set: async () => {
                    throw new Error('Redis mati')
                },
            },
            NO_NAWALA
        )

        const outcome = await searcher.search('kopi')

        assert.lengthOf(outcome.results, 1)
    })
})

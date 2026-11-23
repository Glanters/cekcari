import { test } from '@japa/runner'
import NawalaChecker, {
    type NawalaRequest,
    type NawalaSettings,
    type NawalaTransport,
} from '#services/NawalaChecker'

const SETTINGS: NawalaSettings = {
    apiUrl: 'https://api.contoh.test/api/v1/status',
    apiKey: 'kunci-uji',
    timeoutMs: 1000,
}

function respondWith(status: number, body: unknown): NawalaTransport {
    return async () => ({ status, body })
}

function answer(domain: string, onChange: boolean) {
    return { success: true, data: [{ domain, onChange }] }
}

test.group('NawalaChecker', () => {
    test('domain yang terdaftar di Nawala berstatus blocked', async ({ assert }) => {
        const checker = new NawalaChecker(SETTINGS, respondWith(200, answer('tokoku.com', true)))

        assert.equal(await checker.check('tokoku.com'), 'blocked')
    })

    test('domain yang tidak terdaftar berstatus safe', async ({ assert }) => {
        const checker = new NawalaChecker(SETTINGS, respondWith(200, answer('tokoku.com', false)))

        assert.equal(await checker.check('tokoku.com'), 'safe')
    })

    test('mengirim host dan kunci API ke alamat yang dikonfigurasi', async ({ assert }) => {
        let sent: NawalaRequest | null = null
        const checker = new NawalaChecker(SETTINGS, async (request) => {
            sent = request

            return { status: 200, body: answer('tokoku.com', false) }
        })

        await checker.check('tokoku.com')

        assert.deepEqual(sent, {
            url: SETTINGS.apiUrl,
            hosts: ['tokoku.com'],
            apiKey: SETTINGS.apiKey,
            timeoutMs: SETTINGS.timeoutMs,
        })
    })

    test('mengecek banyak host dalam satu permintaan dan melewati host yang tidak valid', async ({
        assert,
    }) => {
        const requests: NawalaRequest[] = []
        const checker = new NawalaChecker(SETTINGS, async (request) => {
            requests.push(request)

            return {
                status: 200,
                body: {
                    success: true,
                    data: [
                        { domain: 'tokoku.com', onChange: true },
                        { domain: 'warungku.id', onChange: false },
                    ],
                },
            }
        })

        const statuses = await checker.checkMany([
            'Tokoku.com',
            'warungku.id',
            'tokoku.com',
            '192.168.1.1',
            'bukan domain',
        ])

        assert.lengthOf(requests, 1)
        assert.deepEqual(requests[0].hosts, ['tokoku.com', 'warungku.id'])
        assert.deepEqual(
            [...statuses.entries()],
            [
                ['tokoku.com', 'blocked'],
                ['warungku.id', 'safe'],
            ]
        )
    })

    test('jawaban yang gagal atau tidak dikenali tidak pernah dianggap aman', async ({
        assert,
    }) => {
        const unrecognised: NawalaTransport[] = [
            respondWith(401, { success: false, message: 'API key tidak valid.' }),
            respondWith(403, { success: false }),
            respondWith(502, { success: false }),
            respondWith(200, 'bukan json'),
            respondWith(200, { success: true, data: [] }),
            respondWith(200, answer('situs-lain.com', false)),
            respondWith(200, {
                success: true,
                data: [{ domain: 'tokoku.com', onChange: 'false' }],
            }),
            async () => {
                throw new Error('koneksi terputus')
            },
        ]

        for (const transport of unrecognised) {
            assert.isNull(await new NawalaChecker(SETTINGS, transport).check('tokoku.com'))
        }
    })

    test('tanpa alamat https atau kunci API, pengecekan dilewati tanpa menghubungi layanan', async ({
        assert,
    }) => {
        const transport: NawalaTransport = async () => {
            throw new Error('Tidak boleh dipanggil')
        }
        const unconfigured: NawalaSettings[] = [
            { ...SETTINGS, apiUrl: '' },
            { ...SETTINGS, apiUrl: 'http://api.contoh.test/api/v1/status' },
            { ...SETTINGS, apiKey: '' },
        ]

        for (const settings of unconfigured) {
            const checker = new NawalaChecker(settings, transport)

            assert.isFalse(checker.isConfigured())
            assert.isNull(await checker.check('tokoku.com'))
        }
    })
})

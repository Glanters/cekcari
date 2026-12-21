import { test } from '@japa/runner'
import ComplaintSource, { type SourceRequest, type SourceResponse } from '#services/ComplaintSource'

function snapshotOf(name: string): string {
    return JSON.stringify({ data: { url: null }, memo: { name } }).replaceAll('"', '&quot;')
}

const HOME_PAGE = `
    <div wire:snapshot="${snapshotOf('site')}"></div>
    <div wire:snapshot="${snapshotOf('search-site')}">
        <form><input type="hidden" name="_token" value="token-uji"></form>
    </div>`

function answer(overrides: Partial<SourceResponse> = {}): SourceResponse {
    return { status: 200, headers: {}, cookies: [], body: '', ...overrides }
}

const HOME = answer({
    cookies: ['sesi=abc; path=/; httponly', 'XSRF=def; path=/'],
    body: HOME_PAGE,
})

function effects(value: Record<string, unknown>): SourceResponse {
    return answer({ body: JSON.stringify({ components: [{ effects: value }] }) })
}

const CLEAR = effects({ redirect: 'https://www.aduankonten.id/submission/submit-form' })
const REPORTED = effects({ dispatches: [{ name: 'dispatch-search-site-modal' }] })

// Jawaban dipakai berurutan; permintaan yang lebih banyak dari jawabannya dianggap galat jaringan.
function sourceAnswering(...answers: SourceResponse[]) {
    const requests: SourceRequest[] = []
    const source = new ComplaintSource(async (request) => {
        requests.push(request)
        const next = answers.shift()

        if (next === undefined) {
            throw new Error('koneksi terputus')
        }

        return next
    })

    return { source, requests }
}

test.group('ComplaintSource', () => {
    test('membedakan alamat yang sudah dan belum dilaporkan', async ({ assert }) => {
        const { source, requests } = sourceAnswering(
            HOME,
            CLEAR,
            REPORTED,
            effects({ redirect: 'https://www.aduankonten.id/page/blocked' }),
            effects({ html: '<h2>Sudah ada yang melaporkan konten ini!</h2>' })
        )

        assert.deepEqual(await source.check('www.bersih.test'), {
            kind: 'checked',
            status: 'clear',
        })

        for (const host of ['modal.test', 'blokir.test', 'teks.test']) {
            assert.deepEqual(await source.check(host), { kind: 'checked', status: 'reported' })
        }

        // Halaman depan cukup dimuat sekali untuk beberapa pengecekan.
        assert.deepEqual(
            requests.map((request) => request.method),
            ['GET', 'POST', 'POST', 'POST', 'POST']
        )
        assert.equal(requests[1].headers.Cookie, 'sesi=abc; XSRF=def')
        const payload = JSON.parse(requests[1].body ?? '')
        assert.equal(payload._token, 'token-uji')
        assert.equal(JSON.parse(payload.components[0].snapshot).memo.name, 'search-site')
        assert.deepEqual(payload.components[0].updates, { url: 'bersih.test' })
    })

    test('memperkenalkan diri apa adanya', async ({ assert }) => {
        const { source, requests } = sourceAnswering(HOME, CLEAR)
        await source.check('a.test')

        for (const request of requests) {
            assert.match(request.headers['User-Agent'], /^CekCariBot/)
        }
    })

    test('penolakan, batas laju, dan gangguan dilaporkan tanpa mencoba lagi', async ({
        assert,
    }) => {
        const refused = sourceAnswering(
            answer({ status: 403, headers: { 'cf-mitigated': 'challenge' } })
        )
        assert.deepEqual(await refused.source.check('a.test'), { kind: 'refused' })
        assert.lengthOf(refused.requests, 1)

        const resetAt = Math.floor(Date.now() / 1000) + 90
        const limited = sourceAnswering(
            HOME,
            answer({ status: 429, headers: { 'x-ratelimit-reset': String(resetAt) } })
        )
        assert.deepEqual(await limited.source.check('a.test'), {
            kind: 'rate_limited',
            retryAt: new Date(resetAt * 1000),
        })

        const broken = sourceAnswering(answer({ status: 502 }))
        assert.deepEqual(await broken.source.check('a.test'), { kind: 'unreachable' })

        const offline = sourceAnswering()
        assert.deepEqual(await offline.source.check('a.test'), { kind: 'unreachable' })
    })

    test('sesi yang kedaluwarsa dimuat ulang satu kali', async ({ assert }) => {
        const renewed = sourceAnswering(HOME, answer({ status: 419 }), HOME, CLEAR)
        assert.deepEqual(await renewed.source.check('a.test'), {
            kind: 'checked',
            status: 'clear',
        })

        const stuck = sourceAnswering(HOME, answer({ status: 419 }), HOME, answer({ status: 419 }))
        assert.deepEqual(await stuck.source.check('a.test'), { kind: 'unrecognized' })
        assert.lengthOf(stuck.requests, 4)
    })

    test('jawaban yang tidak dikenali tidak pernah dianggap bersih', async ({ assert }) => {
        for (const strange of [
            answer({ body: '<html>bukan JSON</html>' }),
            answer({ body: '{}' }),
            effects({ redirect: 'https://www.aduankonten.id/login' }),
        ]) {
            const { source } = sourceAnswering(HOME, strange)
            assert.deepEqual(await source.check('a.test'), { kind: 'unrecognized' })
        }

        const { source } = sourceAnswering(answer({ body: '<html>Halaman baru</html>' }))
        assert.deepEqual(await source.check('a.test'), { kind: 'unrecognized' })
    })
})

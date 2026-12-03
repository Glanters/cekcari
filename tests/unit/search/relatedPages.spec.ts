import { test } from '@japa/runner'
import { distinctRelatedPages, pathLabel } from '#support/relatedPages'

const page = (url: string, title: string | null, snippet = 'Selamat datang di LINETOGEL.') => ({
    url,
    title,
    snippet,
})

test.group('Halaman terkait yang tidak berulang', () => {
    test('nama dari alamat: {url}')
        .with([
            { url: 'https://a.com/news/522', expected: 'News 522' },
            { url: 'https://a.com/forgot-password', expected: 'Forgot Password' },
            { url: 'https://a.com/promo%20baru/', expected: 'Promo Baru' },
            { url: 'https://a.com/?ref=1', expected: null },
        ])
        .run(({ assert }, { url, expected }) => {
            assert.equal(pathLabel(url), expected)
        })

    test('halaman berisi sama hanya tampil sekali di seluruh hasil', ({ assert }) => {
        const mirrorPages = (host: string) => [
            page(`https://${host}/register`, 'LINETOGEL - Situs Toto'),
            page(`https://${host}/referral`, 'LINETOGEL - Situs Toto'),
        ]

        const [first, second] = distinctRelatedPages(
            [mirrorPages('a.com'), mirrorPages('b.com')],
            3
        )

        assert.deepEqual(
            first.map((item) => item.url),
            ['https://a.com/register']
        )
        assert.deepEqual(second, [])
    })

    test('halaman berjudul sama tetapi berisi beda diberi nama dari alamatnya', ({ assert }) => {
        const [pages] = distinctRelatedPages(
            [
                [
                    page('https://a.com/register', 'LINETOGEL', 'Formulir daftar akun.'),
                    page('https://a.com/promotion', 'LINETOGEL', 'Bonus member baru.'),
                    page('https://a.com/rtp', 'RTP Hari Ini', 'Daftar RTP.'),
                ],
            ],
            3
        )

        assert.deepEqual(
            pages.map((item) => item.title),
            ['Register', 'Promotion', 'RTP Hari Ini']
        )
    })

    test('paling banyak sesuai batas per hasil', ({ assert }) => {
        const [pages] = distinctRelatedPages(
            [['a', 'b', 'c', 'd'].map((path) => page(`https://a.com/${path}`, path, path))],
            3
        )

        assert.lengthOf(pages, 3)
    })
})

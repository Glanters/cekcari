import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import limiter from '@adonisjs/limiter/services/main'
import { DateTime } from 'luxon'
import { search } from '#tests/helpers'
import { HIGHLIGHT_END, HIGHLIGHT_START } from '#services/SearchService'
import {
    attachTag,
    createDomain,
    createDomains,
    createPage,
    softDelete,
} from '#tests/functional/search/fixtures'

type ResultItem = {
    id: number
    host: string
    description: string
    related_pages: { url: string; snippet: string }[]
}

test.group('API pencarian', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())
    // Batas 120 permintaan per menit per IP tidak boleh terbawa dari test sebelumnya.
    group.each.setup(() => limiter.clear(['memory']))

    test('menampilkan domain yang terdaftar dan menyembunyikan yang sudah dihapus', async ({
        client,
    }) => {
        await createDomain({ title: 'Kopi Nusantara', host: 'kopinusantara.id' })
        await softDelete(await createDomain({ title: 'Kopi Lama', host: 'kopilama.id' }))

        const response = await search(client).get('/api/v1/search-results?q=kopi')

        response.assertStatus(200)
        response.assertBodyContains({
            success: true,
            data: {
                pagination: { total: 1 },
                items: [{ host: 'kopinusantara.id' }],
                is_fuzzy: false,
            },
        })
    })

    test('menyembunyikan domain yang terblokir Nawala, termasuk yang dipromosikan', async ({
        client,
        assert,
    }) => {
        await createDomain({ title: 'Kopi Aman', host: 'kopiaman.id', nawalaStatus: 'safe' })
        await createDomain({ title: 'Kopi Baru', host: 'kopibaru.id', nawalaStatus: null })
        await createDomain({ title: 'Kopi Blokir', host: 'kopiblokir.id', nawalaStatus: 'blocked' })
        await createDomain({
            title: 'Kopi Promo Blokir',
            host: 'kopipromo.id',
            nawalaStatus: 'blocked',
            isPromoted: true,
        })

        const response = await search(client).get('/api/v1/search-results?q=kopi')

        response.assertStatus(200)
        const hosts = (response.body().data.items as ResultItem[]).map((item) => item.host)
        assert.sameMembers(hosts, ['kopiaman.id', 'kopibaru.id'])
        assert.isNull(response.body().data.promoted ?? null)
    })

    test('menemukan domain dari judul halaman hasil crawl beserta cuplikan bersorot', async ({
        client,
        assert,
    }) => {
        const domain = await createDomain({
            title: 'Tokoku',
            host: 'tokoku.com',
            description: 'Toko perabot rumah tangga lengkap',
        })
        await createPage(domain, {
            url: 'https://tokoku.com/wajan',
            title: 'Wajan Keramik',
            content: 'Wajan anti lengket dengan lapisan keramik untuk memasak sehari-hari.',
        })

        const response = await search(client).get('/api/v1/search-results?q=keramik')
        response.assertStatus(200)

        const [first] = response.body().data.items as ResultItem[]
        assert.equal(first.id, Number(domain.id))
        assert.equal(first.related_pages[0].url, 'https://tokoku.com/wajan')
        assert.include(first.related_pages[0].snippet, `${HIGHLIGHT_START}keramik${HIGHLIGHT_END}`)
    })

    test('situs yang hanya menyebut kata kunci di deskripsi atau isi halaman tidak ditampilkan', async ({
        client,
        assert,
    }) => {
        // Menu link-in-bio dan halaman buku mimpi menyebut hampir semua kata umum.
        await createDomain({
            title: 'linetogel88 @ official.link',
            host: 'official.link',
            description: 'LOGIN DAFTAR TELEGRAM YOUTUBE BUKTI PEMBAYARAN',
        })
        const dreamBook = await createDomain({ title: 'LINETOGEL', host: 'line2807.test' })
        await createPage(dreamBook, {
            url: 'https://line2807.test/dream-book',
            title: 'Buku Mimpi',
            content: 'Tepung Kopi 3D 050 YouTube 3D 051',
        })
        await createDomain({ title: 'YouTube Downloader', host: 'unduhvideo.test' })

        const youtube = await search(client).get('/api/v1/search-results?q=youtube&exact=true')
        const kopi = await search(client).get('/api/v1/search-results?q=kopi&exact=true')

        assert.deepEqual(
            (youtube.body().data.items as ResultItem[]).map((item) => item.host),
            ['unduhvideo.test']
        )
        assert.lengthOf(kopi.body().data.items, 0)
    })

    test('tidak mengulang halaman utama sebagai halaman terkait dan mengirim deskripsi utuh', async ({
        client,
        assert,
    }) => {
        const description =
            'Situs ini berisi panduan lengkap memasak rendang untuk pemula di rumah.'
        const domain = await createDomain({
            url: 'https://resep.id',
            host: 'resep.id',
            description,
        })
        await createPage(domain, {
            url: 'https://resep.id/',
            title: 'Beranda',
            content: 'Panduan rendang',
        })
        await createPage(domain, {
            url: 'https://resep.id/rendang',
            title: 'Rendang',
            content: 'Resep rendang padang',
        })

        const response = await search(client).get('/api/v1/search-results?q=rendang')
        response.assertStatus(200)

        const [first] = response.body().data.items as ResultItem[]
        assert.lengthOf(first.related_pages, 1)
        assert.equal(first.related_pages[0].url, 'https://resep.id/rendang')
        assert.equal(
            first.description.replaceAll(HIGHLIGHT_START, '').replaceAll(HIGHLIGHT_END, ''),
            description
        )
    })

    test('isi teks halaman utama tidak dicocokkan, judul halaman utama tetap dicocokkan', async ({
        client,
        assert,
    }) => {
        // Beranda yang menyalin menu toko online tersembunyi tidak boleh muncul untuk "makanan".
        const stuffed = await createDomain({
            url: 'https://togel-uji.test',
            host: 'togel-uji.test',
            title: 'Togel Uji Resmi',
        })
        await createPage(stuffed, {
            url: 'https://togel-uji.test/',
            title: 'Togel Uji Resmi',
            content: 'Suplemen Makanan Makanan Bayi Makanan Ringan Daftar Togel',
        })
        const titled = await createDomain({ url: 'https://dapur.test', host: 'dapur.test' })
        await createPage(titled, {
            url: 'https://dapur.test/',
            title: 'Dapur Makanan Nusantara',
            content: 'Selamat datang',
        })

        const response = await search(client).get('/api/v1/search-results?q=makanan')

        response.assertStatus(200)
        assert.deepEqual(
            (response.body().data.items as ResultItem[]).map((item) => item.host),
            ['dapur.test']
        )
    })

    test('menemukan situs yang nama atau host-nya diawali kata kunci', async ({
        client,
        assert,
    }) => {
        await createDomain({ title: 'JUTAWANBET Resmi', host: 'jutawanbet.com' })
        await createDomain({ title: 'Situs Hoki', host: 'jutawan81605.com' })
        await createDomain({ title: 'Kopi Nusantara', host: 'kopinusantara.id' })

        const response = await search(client).get('/api/v1/search-results?q=jutawan')

        response.assertStatus(200)
        const payload = response.body().data
        assert.equal(payload.pagination.total, 2)
        assert.isFalse(payload.is_fuzzy)
        assert.sameMembers(
            (payload.items as ResultItem[]).map((item) => item.host),
            ['jutawanbet.com', 'jutawan81605.com']
        )
    })

    test('kata kunci di bawah 3 huruf tidak dicocokkan sebagai awalan', async ({
        client,
        assert,
    }) => {
        await createDomain({ title: 'Kopi Nusantara', host: 'kopinusantara.id' })

        const response = await search(client).get('/api/v1/search-results?q=ko&exact=true')

        const payload = response.body().data
        assert.isTrue(payload.is_fuzzy || payload.pagination.total === 0)
    })

    test('menemukan situs yang nama, host, atau tag-nya memuat kata kunci, dengan atau tanpa spasi', async ({
        client,
        assert,
    }) => {
        const wordMatch = await createDomain({ title: 'Situs Toto Resmi', host: 'resmi.test' })
        await createDomain({ title: 'DANATOTO Bandar', host: 'linklist.test' })
        await createDomain({ title: 'Situs Hoki', host: 'patihtoto96.test' })
        await createDomain({ title: 'TV TO TO', host: 'tv.test' })
        const tagged = await createDomain({ title: 'Situs Nanas', host: 'nanas.test' })
        await attachTag(tagged, 'nanastoto')
        await createDomain({ title: 'Kopi Nusantara', host: 'kopinusantara.id' })

        for (const keyword of ['toto', 'to%20to', 'TO-TO']) {
            const response = await search(client).get(
                `/api/v1/search-results?q=${keyword}&exact=true&seed=7`
            )
            const payload = response.body().data
            const items = payload.items as ResultItem[]

            assert.isFalse(payload.is_fuzzy, keyword)
            assert.sameMembers(
                items.map((item) => item.host),
                ['resmi.test', 'linklist.test', 'patihtoto96.test', 'tv.test', 'nanas.test'],
                keyword
            )
        }

        // Kata utuh tetap di atas kecocokan di dalam kata.
        for (const seed of [1, 2, 3, 4, 5]) {
            const response = await search(client).get(`/api/v1/search-results?q=toto&seed=${seed}`)
            const [first] = response.body().data.items as ResultItem[]

            assert.equal(first.id, Number(wordMatch.id))
        }
    })

    test('ujung satu kata yang tersambung ke kata berikutnya tidak dianggap cocok', async ({
        client,
        assert,
    }) => {
        // Tanpa spasi judul ini memuat "...terpercAYAMenuju...", tetapi tidak ada hubungannya dengan ayam.
        await createDomain({
            title: 'Hometogel Official Landingpage! Jalur Terpercaya Menuju Kemenangan',
            host: 'landing.test',
        })
        const tagged = await createDomain({ title: 'Situs Nanas', host: 'nanas.test' })
        await attachTag(tagged, 'percaya menang')
        const across = await createDomain({ title: 'Ternak Ayam Kampung', host: 'ternak.test' })

        const unrelated = await search(client).get('/api/v1/search-results?q=ayam&exact=true')
        assert.deepEqual(
            (unrelated.body().data.items as ResultItem[]).map((item) => item.host),
            ['ternak.test']
        )

        const tagResponse = await search(client).get('/api/v1/search-results?q=yamen&exact=true')
        assert.lengthOf(tagResponse.body().data.items, 0)

        // Kata-kata utuh yang ditulis tanpa spasi tetap cocok.
        const joined = await search(client).get('/api/v1/search-results?q=ayamkampung&exact=true')
        assert.deepEqual(
            (joined.body().data.items as ResultItem[]).map((item) => item.id),
            [Number(across.id)]
        )
    })

    test('awal kata berikutnya yang terpotong tidak dianggap cocok', async ({ client, assert }) => {
        // "Bandar Togel Online" tanpa spasi memuat "togelon", tetapi bukan situs TOGELON.
        await createDomain({
            title: 'DANATOTO Bandar Togel Online Terlengkap',
            host: 'danatoto.test',
        })
        const brand = await createDomain({ title: 'TOGELON Situs Resmi', host: 'resmi.test' })
        const spaced = await createDomain({ title: 'Togel On Resmi', host: 'spasi.test' })

        const response = await search(client).get('/api/v1/search-results?q=togelon&exact=true')

        response.assertStatus(200)
        assert.sameMembers(
            (response.body().data.items as ResultItem[]).map((item) => item.id),
            [Number(brand.id), Number(spaced.id)]
        )
    })

    test('kata keterangan saja tidak membuat situs cocok sebagian', async ({ client, assert }) => {
        await createDomain({ title: 'YOKTOGEL Bandar Togel Online Terbaik', host: 'yok.test' })
        const shop = await createDomain({ title: 'Toko Simcard Cantik', host: 'simcard.test' })

        // Situs togel "Terbaik" tidak berkaitan dengan simcard; yang cocok hanya toko simcard.
        const response = await search(client).get(
            '/api/v1/search-results?q=simcard%20terbaik&exact=true'
        )

        response.assertStatus(200)
        assert.isTrue(response.body().data.is_partial)
        assert.deepEqual(
            (response.body().data.items as ResultItem[]).map((item) => item.id),
            [Number(shop.id)]
        )

        // Tanpa situs simcard sama sekali, tidak ada situs yang ditampilkan (hasil web yang dipakai).
        const none = await search(client).get('/api/v1/search-results?q=pulsa%20terbaik&exact=true')
        assert.lengthOf(none.body().data.items, 0)
    })

    test('nama mirip hanya untuk salah ketik, bukan kata lain yang mirip', async ({
        client,
        assert,
    }) => {
        await createDomain({
            title: 'Buka LINETOGEL di udara.linetogel662.life',
            host: 'udara.linetogel662.life',
        })
        const shop = await createDomain({ title: 'Lazada Indonesia', host: 'lazada.test' })

        // "udang" bukan salah ketik "udara"; "terpercaya" tidak ikut dicari.
        const shrimp = await search(client).get(
            '/api/v1/search-results?q=udang%20terpercaya&exact=true'
        )
        assert.lengthOf(shrimp.body().data.items, 0)

        const typo = await search(client).get('/api/v1/search-results?q=lazda&exact=true')
        assert.isTrue(typo.body().data.is_fuzzy)
        assert.deepEqual(
            (typo.body().data.items as ResultItem[]).map((item) => item.id),
            [Number(shop.id)]
        )
    })

    test('menampilkan situs yang memuat sebagian kata bila tidak ada yang memuat semuanya', async ({
        client,
        assert,
    }) => {
        await createDomain({ title: 'DANATOTO Bandar', host: 'danatoto.test' })
        await createDomain({ title: 'Situs Toto Resmi', host: 'situs-toto.test' })
        // Hanya judulnya yang memuat "Toto"; sebagian kata harus ada di alamat situs atau tag-nya.
        await createDomain({ title: 'Prediksi Toto Hari Ini', host: 'prediksi.test' })
        await createDomain({ title: 'Kopi Nusantara', host: 'kopinusantara.id' })

        const response = await search(client).get(
            '/api/v1/search-results?q=mawar%20toto&exact=true'
        )

        response.assertStatus(200)
        const payload = response.body().data
        assert.isTrue(payload.is_partial)
        assert.isFalse(payload.is_fuzzy)
        assert.sameMembers(
            (payload.items as ResultItem[]).map((item) => item.host),
            ['danatoto.test', 'situs-toto.test']
        )

        const fullMatch = await search(client).get('/api/v1/search-results?q=toto%20bandar')
        assert.isFalse(fullMatch.body().data.is_partial)
        assert.sameMembers(
            (fullMatch.body().data.items as ResultItem[]).map((item) => item.host),
            ['danatoto.test']
        )
    })

    test('kalimat dan pertanyaan tidak dicocokkan dengan satu katanya', async ({
        client,
        assert,
    }) => {
        await createDomain({
            title: 'Antisipasi Twin PULITOTO - Bayaran Hiburan Prize 123',
            host: 'pulitoto002.test',
        })
        await createDomain({ title: 'JUARA88 - Bandar Togel Online', host: 'juara88.test' })
        const tagged = await createDomain({ title: 'Taman Bermain Ceria', host: 'ceria.test' })
        await attachTag(tagged, 'hiburan anak')

        // "Hiburan" hanya ada di judul artikel togel, bukan di alamat atau tag-nya.
        const children = await search(client).get(
            '/api/v1/search-results?q=hiburan%20anak%20anak&exact=true'
        )
        assert.deepEqual(
            (children.body().data.items as ResultItem[]).map((item) => item.host),
            ['ceria.test']
        )

        // Pertanyaan dengan tiga kata isi atau lebih: tidak ada situs yang cocok sebagian, hasil web dipakai.
        const question = await search(client).get(
            '/api/v1/search-results?q=siapa%20juara%20moto%20gp&exact=true'
        )
        assert.lengthOf(question.body().data.items, 0)
    })

    test('kata umum seperti "situs" diabaikan, tetapi brand yang memuatnya tampil paling atas', async ({
        client,
        assert,
    }) => {
        const brand = await createDomain({ title: 'Login SITUSTOTO', host: 'situstoto92.test' })
        await createDomain({ title: 'DANATOTO Bandar', host: 'linklist.test' })
        await createDomain({ title: 'TVTOTO Agen', host: 'tv.test' })
        await createDomain({ title: 'Situs Kopi', host: 'kopi.test' })
        // Menyebut "Situs Toto" sebagai dua kata bukan brand SITUSTOTO, jadi tidak ikut slot teratas.
        await createDomain({ title: 'LINETOGEL - Situs Toto Online', host: 'line1.test' })
        await createDomain({ title: 'LINETOGEL - Situs Toto Online', host: 'line2.test' })
        await createDomain({ title: 'LINETOGEL - Situs Toto Online', host: 'line3.test' })

        for (const seed of [1, 2, 3, 4, 5]) {
            const response = await search(client).get(
                `/api/v1/search-results?q=situs%20toto&exact=true&seed=${seed}`
            )
            const payload = response.body().data
            const items = payload.items as ResultItem[]

            assert.isFalse(payload.is_partial)
            assert.isFalse(payload.is_fuzzy)
            assert.sameMembers(
                items.map((item) => item.host),
                [
                    'situstoto92.test',
                    'linklist.test',
                    'tv.test',
                    'line1.test',
                    'line2.test',
                    'line3.test',
                ]
            )
            assert.equal(items[0].id, Number(brand.id))
        }

        // Dengan tanda hubung pun tidak berubah menjadi "kecuali toto".
        const hyphenated = await search(client).get(
            '/api/v1/search-results?q=situs-toto&exact=true'
        )
        const hyphenatedItems = hyphenated.body().data.items as ResultItem[]
        assert.notInclude(
            hyphenatedItems.map((item) => item.host),
            'kopi.test'
        )
        assert.equal(hyphenatedItems[0].id, Number(brand.id))

        // Kata kunci yang isinya hanya kata umum tetap dicari apa adanya.
        const genericOnly = await search(client).get('/api/v1/search-results?q=situs&exact=true')
        assert.includeMembers(
            (genericOnly.body().data.items as ResultItem[]).map((item) => item.host),
            ['kopi.test', 'situstoto92.test']
        )
    })

    test('brand yang diketik lengkap hanya menampilkan situs bernama itu, bukan yang cocok lewat tag atau frasa umum', async ({
        client,
        assert,
    }) => {
        await createDomain({ title: 'Login SITUSTOTO', host: 'situstoto92.test' })
        await createDomain({ title: 'Daftar Resmi', host: 'situstoto86.test' })
        // "Situs Toto" sebagai dua kata di judul atau tag adalah frasa umum, bukan brand SITUSTOTO.
        await createDomain({ title: 'LINETOGEL - Situs Toto Online', host: 'line1.test' })
        const tagged = await createDomain({ title: 'LINETOGEL Mirror', host: 'line2.test' })
        await attachTag(tagged, 'situs toto')
        const pageOnly = await createDomain({ title: 'Situs Lain', host: 'lain.test' })
        await createPage(pageOnly, {
            url: 'https://lain.test/info',
            title: 'Situstoto Info',
            content: 'Isi halaman.',
        })

        for (const keyword of ['situstoto', 'SITUSTOTO', 'login%20situstoto']) {
            for (const seed of [1, 2, 3]) {
                const response = await search(client).get(
                    `/api/v1/search-results?q=${keyword}&exact=true&seed=${seed}`
                )
                const payload = response.body().data

                assert.sameMembers(
                    (payload.items as ResultItem[]).map((item) => item.host),
                    ['situstoto92.test', 'situstoto86.test'],
                    keyword
                )
                assert.equal(payload.pagination.total, 2, keyword)
            }
        }
    })

    test('brand yang belum terdaftar tetap menampilkan situs yang cocok lewat frasa atau tag', async ({
        client,
        assert,
    }) => {
        await createDomain({ title: 'LINETOGEL - Situs Toto Online', host: 'line1.test' })
        const tagged = await createDomain({ title: 'LINETOGEL Mirror', host: 'line2.test' })
        await attachTag(tagged, 'situs toto')

        const response = await search(client).get('/api/v1/search-results?q=situstoto&exact=true')

        assert.sameMembers(
            (response.body().data.items as ResultItem[]).map((item) => item.host),
            ['line1.test', 'line2.test']
        )
    })

    test('kata kunci rapat di bawah 4 huruf tidak dicari di dalam kata', async ({
        client,
        assert,
    }) => {
        await createDomain({ title: 'Laptopku', host: 'laptopku.test' })

        const response = await search(client).get('/api/v1/search-results?q=top&exact=true')

        const payload = response.body().data
        assert.isTrue(payload.is_fuzzy || payload.pagination.total === 0)
    })

    test('situs yang namanya cocok tampil sebelum situs yang cocok hanya dari judul halamannya', async ({
        client,
        assert,
    }) => {
        const pageOnlyDomains = await createDomains(4, { title: 'Situs Lain' })
        for (const domain of pageOnlyDomains) {
            await createPage(domain, {
                url: `https://${domain.host}/bonus`,
                title: 'Bonus Jutawan',
                content: 'Promo jutawan setiap hari.',
            })
        }
        const namedDomain = await createDomain({ title: 'Jutawan Resmi', host: 'jutawan.id' })

        for (const seed of [1, 2, 3, 4, 5]) {
            const response = await search(client).get(
                `/api/v1/search-results?q=jutawan&seed=${seed}`
            )
            const [first] = response.body().data.items as ResultItem[]

            assert.equal(first.id, Number(namedDomain.id))
        }
    })

    test('menemukan domain dari tag', async ({ client }) => {
        const domain = await createDomain({
            title: 'Situs A',
            description: 'Deskripsi umum situs tanpa kata kunci',
        })
        await attachTag(domain, 'kuliner')

        const response = await search(client).get('/api/v1/search-results?q=kuliner')

        response.assertStatus(200)
        response.assertBodyContains({
            data: { items: [{ id: Number(domain.id) }] },
        })
    })

    test('memberi hasil mirip bila kata kunci salah ketik', async ({ client }) => {
        const domain = await createDomain({ title: 'Tokopedia', host: 'tokopedia.com' })

        const response = await search(client).get('/api/v1/search-results?q=tokopedya')

        response.assertStatus(200)
        // Salah ketik dikoreksi ke kata yang ada di carikan.id; nama mirip hanya jalan terakhir.
        response.assertBodyContains({
            data: {
                corrected_query: 'tokopedia',
                is_fuzzy: false,
                items: [{ id: Number(domain.id) }],
            },
        })
    })

    test('memvalidasi kata kunci pencarian', async ({ client, assert }) => {
        for (const path of ['/api/v1/search-results', '/api/v1/search-results?q=%20%20']) {
            const response = await search(client).get(path)

            response.assertStatus(422)
            assert.properties(response.body().errors, ['q'])
        }
    })

    test('memvalidasi seed urutan', async ({ client, assert }) => {
        for (const seed of ['abc', '0', '2147483648']) {
            const response = await search(client).get(`/api/v1/search-results?q=kopi&seed=${seed}`)

            response.assertStatus(422)
            assert.properties(response.body().errors, ['seed'])
        }
    })

    test('memvalidasi page dan per_page', async ({ client, assert }) => {
        const response = await search(client).get(
            '/api/v1/search-results?q=kopi&page=0&per_page=51'
        )

        response.assertStatus(422)
        assert.properties(response.body().errors, ['page', 'per_page'])
    })

    test('menaruh satu link promosi yang cocok di slot teratas dan tidak mengulangnya di daftar', async ({
        client,
        assert,
    }) => {
        const promotedDomain = await createDomain({ title: 'Kopi Promo', isPromoted: true })
        await createDomains(3, { title: 'Kopi Biasa' })
        await createDomain({ title: 'Teh Promo', isPromoted: true })

        const response = await search(client).get('/api/v1/search-results?q=kopi&seed=12345')
        response.assertStatus(200)

        const payload = response.body().data
        assert.equal(payload.promoted.id, Number(promotedDomain.id))
        assert.notInclude(
            (payload.items as ResultItem[]).map((item) => item.id),
            Number(promotedDomain.id)
        )
        assert.equal(payload.pagination.total, 3)
    })

    test('tidak menampilkan slot promosi bila tidak ada link promosi yang cocok', async ({
        client,
    }) => {
        await createDomain({ title: 'Kopi Biasa' })
        await createDomain({ title: 'Teh Promo', isPromoted: true })

        const response = await search(client).get('/api/v1/search-results?q=kopi')

        response.assertStatus(200)
        response.assertBodyContains({ data: { promoted: null } })
    })

    test('memilih link promosi secara acak di antara yang cocok', async ({ client, assert }) => {
        const promotedDomains = await createDomains(5, { title: 'Kopi Promo', isPromoted: true })
        const promotedIds = promotedDomains.map((domain) => Number(domain.id))
        const pickedIds = new Set<number>()

        for (let seed = 1; seed <= 40; seed++) {
            const response = await search(client).get(`/api/v1/search-results?q=kopi&seed=${seed}`)
            pickedIds.add(response.body().data.promoted.id)
        }

        assert.isAbove(pickedIds.size, 1)
        assert.includeMembers(promotedIds, [...pickedIds])
    })

    test('mengacak urutan per seed tetapi konsisten antarhalaman untuk seed yang sama', async ({
        client,
        assert,
    }) => {
        const rollingDomains = await createDomains(12, { title: 'Kopi Rolling' })
        const allIds = rollingDomains.map((domain) => Number(domain.id))

        const orderFor = async (seed: number) => {
            const ids: number[] = []

            for (const page of [1, 2, 3]) {
                const response = await search(client).get(
                    `/api/v1/search-results?q=kopi&seed=${seed}&per_page=5&page=${page}`
                )
                ids.push(...(response.body().data.items as ResultItem[]).map((item) => item.id))
            }

            return ids
        }

        const firstVisitor = await orderFor(111)

        assert.sameMembers(firstVisitor, allIds)
        assert.lengthOf(firstVisitor, allIds.length)
        assert.deepEqual(await orderFor(111), firstVisitor)
        assert.notDeepEqual(await orderFor(222), firstVisitor)
    })

    test('situs mirror dengan judul dan deskripsi sama tampil dengan teks berbeda', async ({
        client,
        assert,
    }) => {
        const mirror = {
            title: 'DEPOBOS LINK GAME ONLINE TERPERCAYA',
            description: 'DEPOBOS adalah bandar online terlengkap. Satu nama terus mencuat.',
        }
        const original = await createDomain({
            ...mirror,
            host: 'depobos90.com',
            url: 'https://depobos90.com',
        })
        await createDomain({ ...mirror, host: 'depobos45.com', url: 'https://depobos45.com' })
        await createDomain({ ...mirror, host: 'depobos19.com', url: 'https://depobos19.com' })
        await createDomain({ title: 'Kopi Depobos', host: 'kopi.id', url: 'https://kopi.id' })

        const response = await search(client).get('/api/v1/search-results?q=depobos')
        response.assertStatus(200)

        const plain = (text: string) =>
            text.replaceAll(HIGHLIGHT_START, '').replaceAll(HIGHLIGHT_END, '')
        const items = response.body().data.items as (ResultItem & { title: string })[]
        const byHost = new Map(items.map((item) => [item.host, item]))

        assert.equal(plain(byHost.get('depobos90.com')!.title), mirror.title)
        assert.equal(plain(byHost.get('depobos90.com')!.description), mirror.description)
        assert.equal(
            plain(byHost.get('depobos45.com')!.title),
            'DEPOBOS — Link Alternatif depobos45.com'
        )
        assert.equal(plain(byHost.get('depobos19.com')!.title), 'depobos19.com | DEPOBOS')
        assert.include(plain(byHost.get('depobos45.com')!.description), 'depobos45.com')
        assert.equal(plain(byHost.get('kopi.id')!.title), 'Kopi Depobos')
        assert.lengthOf(new Set(items.map((item) => plain(item.title))), 4)
        assert.lengthOf(new Set(items.map((item) => plain(item.description))), 4)
        // Kata kunci tetap disorot di teks variasi; data asli di database tidak berubah.
        assert.include(
            byHost.get('depobos45.com')!.title,
            `${HIGHLIGHT_START}DEPOBOS${HIGHLIGHT_END}`
        )
        await original.refresh()
        assert.equal(original.title, mirror.title)
    })

    test('judul dan deskripsi isian pemilik tampil apa adanya meski sama dengan situs lain', async ({
        client,
        assert,
    }) => {
        const mirror = { title: 'DEPOBOS LINK RESMI', description: 'DEPOBOS situs resmi.' }
        await createDomain({ ...mirror, host: 'depobos90.com', url: 'https://depobos90.com' })
        await createDomain({
            ...mirror,
            host: 'depobos45.com',
            url: 'https://depobos45.com',
            titleEditedAt: DateTime.now(),
            descriptionEditedAt: DateTime.now(),
        })

        const response = await search(client).get('/api/v1/search-results?q=depobos')
        response.assertStatus(200)

        const plain = (text: string) =>
            text.replaceAll(HIGHLIGHT_START, '').replaceAll(HIGHLIGHT_END, '')
        const items = response.body().data.items as (ResultItem & { title: string })[]
        const edited = items.find((item) => item.host === 'depobos45.com')!
        assert.equal(plain(edited.title), mirror.title)
        assert.equal(plain(edited.description), mirror.description)
    })

    test('halaman terkait yang isinya kembar tidak diulang di hasil lain', async ({
        client,
        assert,
    }) => {
        const content = 'Selamat datang di LINETOGEL bandar togel terbaik.'
        const first = await createDomain({
            title: 'LINETOGEL',
            host: 'linetogel1.com',
            url: 'https://linetogel1.com',
        })
        const second = await createDomain({
            title: 'LINETOGEL',
            host: 'linetogel2.com',
            url: 'https://linetogel2.com',
        })

        for (const domain of [first, second]) {
            for (const path of ['register', 'referral', 'news/522']) {
                await createPage(domain, {
                    url: `${domain.url}/${path}`,
                    title: 'LINETOGEL - Situs Toto',
                    content,
                })
            }
        }

        const response = await search(client).get('/api/v1/search-results?q=linetogel')
        response.assertStatus(200)

        const items = response.body().data.items as ResultItem[]
        const pageCounts = items.map((item) => item.related_pages.length)
        assert.sameMembers(pageCounts, [1, 0])
    })

    test('mengirim penanda sorotan dan bentuk pagination standar', async ({ client }) => {
        await createDomain({ title: 'Kopi Nusantara' })

        const response = await search(client).get('/api/v1/search-results?q=kopi')

        response.assertStatus(200)
        response.assertBodyContains({
            success: true,
            message: 'Hasil pencarian berhasil diambil',
            data: {
                items: [
                    {
                        title: `${HIGHLIGHT_START}Kopi${HIGHLIGHT_END} Nusantara`,
                        logo_url: null,
                        related_pages: [],
                    },
                ],
                pagination: { page: 1, per_page: 10, total: 1, last_page: 1 },
                highlight: { start: HIGHLIGHT_START, end: HIGHLIGHT_END },
            },
        })
    })
})

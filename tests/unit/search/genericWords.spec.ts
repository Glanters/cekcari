import { test } from '@japa/runner'
import { partialSearchWords, withoutGenericWords } from '#services/SearchService'

test.group('Kata umum di kata kunci', () => {
    test('membuang kata umum beserta tanda baca yang menempel', ({ assert }) => {
        assert.equal(withoutGenericWords('situs toto'), 'toto')
        assert.equal(withoutGenericWords('Situs Toto Resmi'), 'Toto')
        // Sisa "-" akan dibaca sebagai "kecuali toto".
        assert.equal(withoutGenericWords('situs-toto'), 'toto')
        assert.equal(withoutGenericWords('web-kopi'), 'kopi')
        assert.equal(withoutGenericWords('login_toto'), 'toto')
        assert.equal(withoutGenericWords('link: kopi'), 'kopi')
    })

    test('tidak menyisakan "or" yang menjadi kata wajib', ({ assert }) => {
        assert.equal(withoutGenericWords('situs or toto'), 'toto')
        assert.equal(withoutGenericWords('toto or link'), 'toto')
        assert.equal(withoutGenericWords('toto or situs kopi'), 'toto or kopi')
    })

    test('kata kunci yang hanya kata umum dan kata yang memuat kata umum tidak diubah', ({
        assert,
    }) => {
        assert.equal(withoutGenericWords('situs'), 'situs')
        assert.equal(withoutGenericWords('link alternatif'), 'link alternatif')
        assert.equal(withoutGenericWords('situstoto'), 'situstoto')
        assert.equal(withoutGenericWords('weblink kopi'), 'weblink kopi')
        assert.equal(withoutGenericWords('oregano'), 'oregano')
    })
})

test.group('Kata untuk pencarian sebagian kata', () => {
    test('melewati kata keterangan yang ada di judul banyak situs', ({ assert }) => {
        assert.deepEqual(partialSearchWords('simcard terbaik'), ['simcard'])
        assert.deepEqual(partialSearchWords('Harga Simcard Murah Terbaru'), ['simcard'])
        assert.deepEqual(partialSearchWords('mawar toto'), ['mawar', 'toto'])
    })

    test('tidak mencari sebagian kata untuk satu kata atau kata keterangan saja', ({ assert }) => {
        assert.deepEqual(partialSearchWords('simcard'), [])
        assert.deepEqual(partialSearchWords('murah terbaik'), [])
        // Pertanyaan atau kalimat dengan lebih dari dua kata isi ("gp" ikut dihitung).
        assert.deepEqual(partialSearchWords('siapa juara moto gp'), [])
        assert.deepEqual(partialSearchWords('hiburan anak anak'), ['hiburan', 'anak'])
    })
})

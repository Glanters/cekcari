import { test } from '@japa/runner'
import { editDistance, isTypoOf, textWords } from '#services/typoMatch'

test.group('Batas salah ketik nama mirip', () => {
    test('menghitung jarak huruf dan berhenti setelah batas', ({ assert }) => {
        assert.equal(editDistance('lazda', 'lazada', 2), 1)
        assert.equal(editDistance('udang', 'udara', 2), 2)
        assert.equal(editDistance('udang', 'tokopedia', 2), 3)
    })

    test('salah ketik satu atau dua huruf tetap cocok', ({ assert }) => {
        assert.isTrue(isTypoOf('lazda', textWords('Lazada Indonesia')))
        assert.isTrue(isTypoOf('gojak', textWords('Gojek')))
        assert.isTrue(isTypoOf('tokpedia', textWords('Tokopedia')))
        // Alamat situs sering diberi angka di belakang nama.
        assert.isTrue(isTypoOf('linetogle', textWords('Buka LINETOGEL di linetogel662.life')))
        assert.isTrue(isTypoOf('toto', textWords('DANATOTO Bandar')))
    })

    test('kata lain yang hanya mirip tidak dianggap salah ketik', ({ assert }) => {
        assert.isFalse(isTypoOf('udang', textWords('Buka LINETOGEL di udara.linetogel662.life')))
        assert.isFalse(isTypoOf('simcard', textWords('Situs Togel Online Terbaik')))
    })
})

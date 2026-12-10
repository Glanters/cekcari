import db from '@adonisjs/lucid/services/db'

// Kata yang terlalu pendek terlalu mudah "dikoreksi" menjadi kata lain, jadi dibiarkan apa adanya.
const MIN_CORRECTABLE_LENGTH = 3
const MAX_WORDS = 6
// Kemiripan trigram minimal agar sebuah kata dianggap salah ketik dari kata di kosakata.
const SIMILARITY_THRESHOLD = 0.4
// Kata kosakata yang menjadi awal kata ketikan dengan sisa sepanjang ini atau lebih bukan salah ketik,
// melainkan kata lain: "makanan" tidak boleh dikoreksi menjadi "maka" atau "makan" (akhiran -an, -nya,
// -kan minimal 2 huruf). Satu huruf lebih tetap dikoreksi ("nusantaraa" → "nusantara").
const MIN_EXTRA_LETTERS_FOR_OTHER_WORD = 2
// Koreksi menghitung kemiripan atas seluruh kosakata; dibatasi agar kata acak dari publik tidak menahan database.
const CORRECTION_TIMEOUT_MS = 2000
// Kode kesalahan PostgreSQL saat statement_timeout terlewati.
const QUERY_CANCELED_CODE = '57014'

/**
 * Kosakata = kata yang bisa memasukkan situs ke hasil: judul dan alamat situs yang masih terdaftar,
 * serta tag-nya. Kata yang hanya ada di deskripsi tidak dipakai, karena koreksi ke kata itu tetap tidak
 * menemukan situs apa pun (lihat SearchService).
 */
const VOCABULARY_SQL = `
    SELECT word, nentry FROM ts_stat(
        'SELECT ts_filter(search_vector, ''{a,b}'') FROM domains
         WHERE deleted_at IS NULL AND nawala_status IS DISTINCT FROM ''blocked'''
    )
    UNION ALL
    SELECT word, nentry FROM ts_stat(
        'SELECT to_tsvector(''simple'', tags.name) FROM tags
         WHERE EXISTS (
             SELECT 1 FROM domain_tag
             JOIN domains ON domains.id = domain_tag.domain_id
             WHERE domain_tag.tag_id = tags.id AND domains.deleted_at IS NULL
                 AND domains.nawala_status IS DISTINCT FROM ''blocked''
         )'
    )
`

type CorrectionRow = { typed_word: string; is_known: boolean; candidate: string | null }

export function wordsOf(keyword: string): string[] {
    return (keyword.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, MAX_WORDS)
}

export default class SpellingCorrector {
    // Melewati batas waktu berarti tidak ada koreksi (pencarian lanjut ke jalur berikutnya), bukan error 500.
    private async queryWithTimeout(sql: string, bindings: (string | number)[]) {
        try {
            return await db.transaction(async (trx) => {
                await trx.rawQuery(`SET LOCAL statement_timeout = ${CORRECTION_TIMEOUT_MS}`)

                return trx.rawQuery(sql, bindings)
            })
        } catch (error) {
            if ((error as { code?: string }).code === QUERY_CANCELED_CODE) {
                return null
            }

            throw error
        }
    }

    /**
     * Mengembalikan kata kunci yang sudah dikoreksi, atau null bila tidak ada yang perlu dikoreksi.
     * Hanya kata yang tidak ada di kosakata yang diganti; kata yang benar dibiarkan.
     */
    async correct(keyword: string): Promise<string | null> {
        const words = wordsOf(keyword)

        if (words.length === 0) {
            return null
        }

        // Satu placeholder per kata: knex mengembangkan array binding menjadi daftar, bukan array SQL.
        const typedWords = `ARRAY[${words.map(() => '?').join(', ')}]::text[]`
        const result = await this.queryWithTimeout(
            `WITH vocabulary AS (${VOCABULARY_SQL}),
            typed AS (
                SELECT typed_word, position
                FROM unnest(${typedWords}) WITH ORDINALITY AS input(typed_word, position)
            )
            SELECT
                typed.typed_word,
                EXISTS (SELECT 1 FROM vocabulary WHERE vocabulary.word = typed.typed_word) AS is_known,
                (
                    SELECT vocabulary.word FROM vocabulary
                    WHERE similarity(vocabulary.word, typed.typed_word) > ?
                        AND NOT (
                            left(typed.typed_word, length(vocabulary.word)) = vocabulary.word
                            AND length(typed.typed_word) - length(vocabulary.word) >= ?
                        )
                    ORDER BY similarity(vocabulary.word, typed.typed_word) DESC,
                        vocabulary.nentry DESC,
                        vocabulary.word ASC
                    LIMIT 1
                ) AS candidate
            FROM typed
            ORDER BY typed.position`,
            [...words, SIMILARITY_THRESHOLD, MIN_EXTRA_LETTERS_FOR_OTHER_WORD]
        )

        if (!result) {
            return null
        }

        const corrected = (result.rows as CorrectionRow[]).map((row) =>
            row.typed_word.length >= MIN_CORRECTABLE_LENGTH && !row.is_known && row.candidate
                ? row.candidate
                : row.typed_word
        )
        const correctedKeyword = corrected.join(' ')

        return correctedKeyword !== words.join(' ') ? correctedKeyword : null
    }
}

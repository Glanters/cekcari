import BlockedKeyword from '#models/BlockedKeyword'
import { compactText } from '#support/compactText'

// Kata blokir yang terlalu pendek ("to") akan memblokir hampir semua pencarian ("tokopedia").
export const MIN_PHRASE_CHARACTERS = 3

// Bentuk simpan: huruf kecil dengan spasi tunggal, supaya " Mawar  TOTO " dan "mawar toto" dianggap sama.
export function normalizePhrase(phrase: string): string {
    return phrase.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * True bila salah satu kata kunci memuat kata blokir, tanpa memedulikan spasi dan tanda baca:
 * kata blokir "toto" juga berlaku untuk "mawar toto", "to to", dan "danatoto".
 */
export async function isWebSearchBlocked(keywords: (string | null)[]): Promise<boolean> {
    const compactKeywords = keywords
        .filter((keyword): keyword is string => keyword !== null)
        .map(compactText)
        .filter((keyword) => keyword.length > 0)

    if (compactKeywords.length === 0) {
        return false
    }

    // Daftar kata blokir kecil dan diatur tangan, jadi cukup dibaca utuh setiap pencarian.
    const blockedPhrases = await BlockedKeyword.query().select('phrase')

    return blockedPhrases.some((blocked) => {
        const compactPhrase = compactText(blocked.phrase)

        return (
            compactPhrase.length > 0 &&
            compactKeywords.some((keyword) => keyword.includes(compactPhrase))
        )
    })
}

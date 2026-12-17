/**
 * Pemeriksa salah ketik untuk pencarian nama mirip. Kemiripan trigram saja tidak bisa membedakan salah
 * ketik ("lazda" → "lazada") dari kata lain ("udang" → "udara"): keduanya bernilai sama. Seperti mesin
 * pencari umum, jumlah huruf yang boleh berbeda dibatasi menurut panjang kata.
 */

// Kata 3–5 huruf boleh berbeda 1 huruf, kata yang lebih panjang 2 huruf; kata lebih pendek harus sama.
export function allowedTypos(word: string): number {
    if (word.length <= 2) {
        return 0
    }

    return word.length <= 5 ? 1 : 2
}

/**
 * Jarak Levenshtein (jumlah huruf yang ditambah, dihapus, atau diganti), berhenti lebih awal begitu
 * melewati batas supaya pemeriksaan banyak situs tetap ringan.
 */
export function editDistance(source: string, target: string, limit: number): number {
    if (Math.abs(source.length - target.length) > limit) {
        return limit + 1
    }

    let previous = Array.from({ length: target.length + 1 }, (_, index) => index)

    for (let row = 1; row <= source.length; row++) {
        const current = [row]
        let rowMinimum = row

        for (let column = 1; column <= target.length; column++) {
            const substitution =
                previous[column - 1] + (source[row - 1] === target[column - 1] ? 0 : 1)
            const value = Math.min(previous[column] + 1, current[column - 1] + 1, substitution)
            current.push(value)
            rowMinimum = Math.min(rowMinimum, value)
        }

        if (rowMinimum > limit) {
            return limit + 1
        }

        previous = current
    }

    return previous[target.length]
}

export function textWords(text: string): string[] {
    return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

// Sama dengan batas pencocokan di dalam kata pada pencarian biasa ("toto" di DANATOTO).
const CONTAINED_MIN_LENGTH = 4

/**
 * true bila kata kunci adalah salah ketik dari salah satu kata (atau awal kata) di teks situs, atau
 * termuat di dalamnya: "tokpedia" untuk "Tokopedia", "linetogle" untuk "linetogel662.com", "toto" untuk
 * "DANATOTO", tetapi bukan "udang" untuk "udara".
 */
export function isTypoOf(keywordWord: string, candidateWords: string[]): boolean {
    const limit = allowedTypos(keywordWord)

    return candidateWords.some((candidate) => {
        if (keywordWord.length >= CONTAINED_MIN_LENGTH && candidate.includes(keywordWord)) {
            return true
        }

        if (editDistance(keywordWord, candidate, limit) <= limit) {
            return true
        }

        // Awal kata yang panjangnya hampir sama: alamat situs sering diberi angka di belakang nama.
        for (let length = keywordWord.length - 1; length <= keywordWord.length + 1; length++) {
            if (
                length > 0 &&
                length < candidate.length &&
                editDistance(keywordWord, candidate.slice(0, length), limit) <= limit
            ) {
                return true
            }
        }

        return false
    })
}

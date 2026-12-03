/**
 * Halaman terkait (sitelink) yang ditampilkan di bawah setiap hasil. Situs mirror sering punya
 * halaman /register, /referral, dst. dengan judul dan cuplikan yang persis sama, sehingga tanpa
 * penyaringan setiap hasil menampilkan blok sitelink yang identik. Aturan di sini:
 * - halaman yang judul + cuplikannya sudah tampil (di hasil lain atau di hasil yang sama) dilewati;
 * - bila dua halaman di satu hasil tetap berjudul sama, judulnya diganti nama dari alamatnya
 *   (mis. /forgot/password menjadi "Forgot Password") agar bisa dibedakan.
 */

export type RelatedPage = { url: string; title: string | null; snippet: string }

function normalized(text: string | null): string {
    return (text ?? '').replaceAll(/\s+/g, ' ').trim().toLowerCase()
}

// Alamat hasil crawl bisa memuat % yang tidak sah; nama halaman tidak boleh menggagalkan pencarian.
function safelyDecoded(segment: string): string {
    try {
        return decodeURIComponent(segment)
    } catch {
        return segment
    }
}

// "news/522" menjadi "News 522"; halaman tanpa jalur (hanya query) tidak punya nama.
export function pathLabel(url: string): string | null {
    const words = new URL(url).pathname
        .split('/')
        .map((segment) =>
            safelyDecoded(segment)
                .replaceAll(/[-_+.]+/g, ' ')
                .trim()
        )
        .filter((segment) => segment.length > 0)
        .join(' ')
        .split(/\s+/)
        .filter((word) => word.length > 0)

    if (words.length === 0) {
        return null
    }

    return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
}

/**
 * pagesPerResult mengikuti urutan tampil (hasil pertama lebih dulu), dan halaman tiap hasil urut
 * dari yang paling cocok. Hasil: paling banyak `limit` halaman berbeda per hasil.
 */
export function distinctRelatedPages(
    pagesPerResult: RelatedPage[][],
    limit: number
): RelatedPage[][] {
    const shownTexts = new Set<string>()

    return pagesPerResult.map((pages) => {
        const kept: RelatedPage[] = []

        for (const page of pages) {
            const text = `${normalized(page.title)}\n${normalized(page.snippet)}`

            if (kept.length === limit || shownTexts.has(text)) {
                continue
            }

            shownTexts.add(text)
            kept.push(page)
        }

        const titleCounts = new Map<string, number>()

        for (const page of kept) {
            const title = normalized(page.title)
            titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1)
        }

        return kept.map((page) =>
            (titleCounts.get(normalized(page.title)) ?? 0) > 1
                ? { ...page, title: pathLabel(page.url) ?? page.title }
                : page
        )
    })
}

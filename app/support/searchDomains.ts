import { domains, seo } from '#config/cekcari'

/**
 * Apakah host ini salah satu domain pencarian (utama atau tambahan). Panel bukan domain pencarian.
 */
export function isSearchHost(hostname: string): boolean {
    return domains.allSearch.includes(hostname.toLowerCase())
}

/**
 * Alamat dasar domain pencarian yang sedang diakses. Setiap domain pencarian memakai alamatnya
 * sendiri untuk canonical, sitemap, dan Open Graph; skema (https) mengikuti SEARCH_URL.
 * Host selain domain pencarian tambahan memakai SEARCH_URL apa adanya.
 */
export function searchUrlOf(hostname: string): string {
    const host = hostname.toLowerCase()

    if (!domains.extraSearch.includes(host)) {
        return seo.searchUrl
    }

    return `${new URL(seo.searchUrl).protocol}//${host}`
}

/**
 * Alamat dasar untuk canonical, sitemap, Open Graph, dan data terstruktur. Bila SEO_CANONICAL_URL diisi,
 * semua domain pencarian menunjuk ke alamat itu sehingga Google hanya mengindeks satu salinan;
 * tautan di dalam halaman tetap relatif, jadi pengunjung tetap berada di domain yang dibukanya.
 */
export function canonicalUrlOf(hostname: string): string {
    return seo.canonicalUrl ?? searchUrlOf(hostname)
}

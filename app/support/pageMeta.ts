import type { HttpContext } from '@adonisjs/core/http'
import { seo } from '#config/cekcari'
import { canonicalUrlOf } from '#support/searchDomains'

/**
 * Tag SEO satu halaman yang dirender di server (lihat resources/views/partials/head.edge).
 */
export type PageSeo = {
    title: string
    description: string
    canonical: string | null
    robots: string
    structuredData: string | null
}

// Data merek untuk Open Graph dan kode verifikasi Search Console/Bing di setiap halaman.
export function siteMetaOf(ctx: HttpContext) {
    return {
        name: seo.siteName,
        imageUrl: `${canonicalUrlOf(ctx.request.hostname() ?? '')}${seo.imagePath}`,
        imageSize: seo.imageSize,
        googleSiteVerification: seo.googleSiteVerification,
        bingSiteVerification: seo.bingSiteVerification,
    }
}

// Server uji: tidak ada satu halaman pun yang boleh masuk indeks mesin pencari.
export function withIndexingPolicy(ctx: HttpContext, page: PageSeo): PageSeo {
    if (seo.isIndexingAllowed) {
        return page
    }

    ctx.response.header('X-Robots-Tag', 'noindex, nofollow')

    return { ...page, robots: 'noindex, nofollow', canonical: null }
}

/**
 * JSON-LD yang aman ditulis mentah di dalam tag script: setara JSON_HEX_TAG | JSON_HEX_AMP,
 * sehingga teks dari database tidak bisa menutup tag <script> lebih awal.
 */
export function structuredDataJson(value: unknown): string {
    return JSON.stringify(value)
        .replace(/</g, '\\u003C')
        .replace(/>/g, '\\u003E')
        .replace(/&/g, '\\u0026')
}

// Sama seperti Str::limit di Laravel: dipotong per karakter (bukan per byte) lalu diberi "...".
export function limitText(value: string, limit: number): string {
    const characters = [...value]

    return characters.length <= limit
        ? value
        : `${characters.slice(0, limit).join('').trimEnd()}...`
}

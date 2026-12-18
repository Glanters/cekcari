import type { HttpContext } from '@adonisjs/core/http'
import { seo } from '#config/cekcari'
import {
    type PageSeo,
    limitText,
    siteMetaOf,
    structuredDataJson,
    withIndexingPolicy,
} from '#support/pageMeta'
import { canonicalUrlOf } from '#support/searchDomains'

const SEARCH_ENTRY = 'resources/js/search.js'
const PANEL_ENTRY = 'resources/js/panel.js'
const MAX_KEYWORD_IN_TITLE = 60

/**
 * Mengirim kerangka SPA beserta tag SEO yang dirender di server, sehingga mesin pencari
 * mendapat judul, deskripsi, canonical, dan aturan index tanpa harus menjalankan JavaScript.
 */
export default class SpaPagesController {
    async searchHome(ctx: HttpContext) {
        return this.render(ctx, SEARCH_ENTRY, {
            title: seo.defaultTitle,
            description: seo.defaultDescription,
            canonical: `${canonicalUrlOf(ctx.request.hostname() ?? '')}/`,
            robots: 'index, follow',
            structuredData: siteStructuredData(canonicalUrlOf(ctx.request.hostname() ?? '')),
        })
    }

    // Halaman hasil pencarian internal tidak diindeks (anjuran Google), tetapi tautannya tetap boleh diikuti.
    async searchResults(ctx: HttpContext) {
        const query = ctx.request.qs().q
        const keyword = limitText(
            typeof query === 'string' ? query.trim() : '',
            MAX_KEYWORD_IN_TITLE
        )

        return this.render(ctx, SEARCH_ENTRY, {
            title: keyword !== '' ? `${keyword} — Hasil pencarian carikan.id` : seo.defaultTitle,
            description: seo.defaultDescription,
            canonical: null,
            robots: 'noindex, follow',
            structuredData: null,
        })
    }

    // Panduan memasang carikan.id sebagai aplikasi di Android dan iPhone; boleh diindeks agar mudah ditemukan.
    async installGuide(ctx: HttpContext) {
        return this.render(ctx, SEARCH_ENTRY, {
            title: `Cara pasang aplikasi ${seo.siteName} di Android dan iPhone`,
            description: `Pasang ${seo.siteName} di layar utama ponsel Android atau iPhone dalam beberapa ketukan, tanpa Play Store atau App Store.`,
            canonical: `${canonicalUrlOf(ctx.request.hostname() ?? '')}/pasang-aplikasi`,
            robots: 'index, follow',
            structuredData: null,
        })
    }

    // Alamat yang tidak dikenal di domain pencarian dijawab 404 sungguhan, bukan halaman kosong berstatus 200.
    async searchNotFound(ctx: HttpContext) {
        ctx.response.status(404)

        return this.render(ctx, SEARCH_ENTRY, {
            title: 'Halaman tidak ditemukan — carikan.id',
            description: seo.defaultDescription,
            canonical: null,
            robots: 'noindex, follow',
            structuredData: null,
        })
    }

    // Panel pemilik tidak boleh muncul di Google sama sekali.
    async panel(ctx: HttpContext) {
        ctx.response.header('X-Robots-Tag', 'noindex, nofollow')

        return this.render(ctx, PANEL_ENTRY, {
            title: `Panel ${seo.siteName}`,
            description: `Panel pemilik situs ${seo.siteName}.`,
            canonical: null,
            robots: 'noindex, nofollow',
            structuredData: null,
        })
    }

    // Hanya domain pencarian yang bisa dipasang sebagai aplikasi (PWA); panel pemilik tetap situs biasa.
    private render(ctx: HttpContext, entry: string, page: PageSeo) {
        return ctx.view.render('app', {
            entry,
            page: withIndexingPolicy(ctx, page),
            isInstallable: entry === SEARCH_ENTRY,
            site: siteMetaOf(ctx),
        })
    }
}

// Data terstruktur agar Google mengenali nama situs "carikan.id" beserta logonya.
function siteStructuredData(baseUrl: string): string {
    const homeUrl = `${baseUrl}/`

    return structuredDataJson({
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': 'WebSite',
                '@id': `${homeUrl}#website`,
                'name': seo.siteName,
                'alternateName': seo.alternateNames,
                'url': homeUrl,
                'description': seo.defaultDescription,
                'inLanguage': 'id-ID',
                'publisher': { '@id': `${homeUrl}#organization` },
            },
            {
                '@type': 'Organization',
                '@id': `${homeUrl}#organization`,
                'name': seo.siteName,
                'alternateName': seo.alternateNames,
                'url': homeUrl,
                'logo': {
                    '@type': 'ImageObject',
                    'url': `${baseUrl}${seo.imagePath}`,
                    'width': seo.imageSize,
                    'height': seo.imageSize,
                },
            },
        ],
    })
}

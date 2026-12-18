import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import type { DateTime } from 'luxon'
import { seo } from '#config/cekcari'
import DirectoryService, { DIRECTORY_PAGE_SIZE } from '#services/DirectoryService'
import { canonicalUrlOf, searchUrlOf } from '#support/searchDomains'

// Batas resmi satu berkas sitemap 50.000 alamat; dibuat lebih kecil agar setiap berkas cepat dibuat.
const SITEMAP_CHUNK_SIZE = 10_000
const SITE_SITEMAP_PATTERN = /^situs-([1-9]\d{0,4})\.xml$/

type SitemapUrl = { loc: string; lastmod: string | null }

/**
 * robots.txt dan sitemap.xml dibuat per domain: domain pencarian terbuka untuk mesin pencari,
 * domain panel ditutup seluruhnya.
 */
@inject()
export default class CrawlerFilesController {
    constructor(private directory: DirectoryService) {}

    async searchRobots({ request, response }: HttpContext) {
        const lines = seo.isIndexingAllowed
            ? [
                  'User-agent: *',
                  'Allow: /',
                  'Disallow: /api/',
                  '',
                  // Semua domain pencarian menunjuk sitemap alamat utama (SEO_CANONICAL_URL bila diisi).
                  `Sitemap: ${canonicalUrlOf(request.hostname() ?? '')}/sitemap.xml`,
              ]
            : ['User-agent: *', 'Disallow: /']

        return response
            .header('Content-Type', 'text/plain; charset=UTF-8')
            .send(`${lines.join('\n')}\n`)
    }

    async panelRobots({ response }: HttpContext) {
        return response
            .header('Content-Type', 'text/plain; charset=UTF-8')
            .send('User-agent: *\nDisallow: /\n')
    }

    /**
     * Deskripsi OpenSearch: browser memakainya untuk menambahkan carikan.id sebagai mesin pencari,
     * sehingga pengunjung bisa mencari langsung dari bilah alamat.
     */
    async searchOpenSearch({ request, response, view }: HttpContext) {
        const document = await view.render('opensearch', {
            searchUrl: searchUrlOf(request.hostname() ?? ''),
            name: seo.siteName,
            description: `Cari situs dan halaman web Indonesia di ${seo.siteName}`,
        })

        return response
            .header('Content-Type', 'application/opensearchdescription+xml; charset=UTF-8')
            .send(document)
    }

    /**
     * Indeks sitemap: halaman tetap, halaman setiap situs (dipecah per 10.000), dan halaman topik.
     * Halaman hasil pencarian sengaja tidak dimasukkan (anjuran Google untuk pencarian internal).
     */
    async searchSitemap({ request, response, view }: HttpContext) {
        const base = canonicalUrlOf(request.hostname() ?? '')
        const [entries, topics] = await Promise.all([
            this.directory.allEntries(),
            this.directory.indexedTopics(),
        ])
        const sitemaps: SitemapUrl[] = [{ loc: `${base}/sitemaps/halaman.xml`, lastmod: null }]

        for (let start = 0; start < entries.length; start += SITEMAP_CHUNK_SIZE) {
            const chunk = entries.slice(start, start + SITEMAP_CHUNK_SIZE)

            sitemaps.push({
                loc: `${base}/sitemaps/situs-${start / SITEMAP_CHUNK_SIZE + 1}.xml`,
                lastmod: latestOf(chunk.map((entry) => entry.lastModified)),
            })
        }

        if (topics.length > 0) {
            sitemaps.push({
                loc: `${base}/sitemaps/topik.xml`,
                lastmod: latestOf(topics.map((topic) => topic.lastModified)),
            })
        }

        return this.sendXml(response, await view.render('sitemap_index', { sitemaps }))
    }

    async searchSitemapPart({ params, request, response, view }: HttpContext) {
        const base = canonicalUrlOf(request.hostname() ?? '')
        const urls = await this.sitemapUrls(String(params.name), base)

        if (urls === null) {
            return response.notFound('Sitemap tidak ditemukan.')
        }

        return this.sendXml(response, await view.render('sitemap', { urls }))
    }

    private async sitemapUrls(name: string, base: string): Promise<SitemapUrl[] | null> {
        if (name === 'halaman.xml') {
            const entries = await this.directory.allEntries()
            const directoryPages = Math.max(1, Math.ceil(entries.length / DIRECTORY_PAGE_SIZE))

            return [
                { loc: `${base}/`, lastmod: null },
                { loc: `${base}/pasang-aplikasi`, lastmod: null },
                { loc: `${base}/topik`, lastmod: null },
                ...Array.from({ length: directoryPages }, (_, index) => ({
                    loc: index === 0 ? `${base}/situs` : `${base}/situs?halaman=${index + 1}`,
                    lastmod: null,
                })),
            ]
        }

        if (name === 'topik.xml') {
            const topics = await this.directory.indexedTopics()

            return topics.map((topic) => ({
                loc: `${base}/topik/${encodeURIComponent(topic.slug)}`,
                lastmod: topic.lastModified.toISODate(),
            }))
        }

        const chunkNumber = SITE_SITEMAP_PATTERN.exec(name)?.[1]

        if (chunkNumber === undefined) {
            return null
        }

        const start = (Number(chunkNumber) - 1) * SITEMAP_CHUNK_SIZE
        const entries = await this.directory.allEntries()
        const chunk = entries.slice(start, start + SITEMAP_CHUNK_SIZE)

        return chunk.length === 0
            ? null
            : chunk.map((entry) => ({
                  loc: `${base}${entry.path}`,
                  lastmod: entry.lastModified.toISODate(),
              }))
    }

    /**
     * Sitemap dibaca Google sebagai daftar alamat, bukan halaman untuk hasil pencarian. noindex
     * mencegah file XML-nya ikut muncul di Google tanpa mengganggu pembacaannya sebagai sitemap.
     */
    private sendXml(response: HttpContext['response'], document: string) {
        return response
            .header('Content-Type', 'application/xml; charset=UTF-8')
            .header('X-Robots-Tag', 'noindex')
            .send(document)
    }
}

function latestOf(dates: DateTime[]): string | null {
    const timestamps = dates.map((date) => date.toMillis())

    return timestamps.length === 0
        ? null
        : new Date(Math.max(...timestamps)).toISOString().slice(0, 10)
}

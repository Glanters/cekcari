import type { HttpContext } from '@adonisjs/core/http'
import { seo } from '#config/cekcari'
import { searchUrlOf } from '#support/searchDomains'

/**
 * robots.txt dan sitemap.xml dibuat per domain: domain pencarian terbuka untuk mesin pencari,
 * domain panel ditutup seluruhnya.
 */
export default class CrawlerFilesController {
    async searchRobots({ request, response }: HttpContext) {
        const lines = seo.isIndexingAllowed
            ? [
                  'User-agent: *',
                  'Allow: /',
                  'Disallow: /api/',
                  '',
                  `Sitemap: ${searchUrlOf(request.hostname() ?? '')}/sitemap.xml`,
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

    // Hanya beranda yang layak diindeks; halaman hasil pencarian sengaja tidak dimasukkan.
    async searchSitemap({ request, response, view }: HttpContext) {
        const searchUrl = searchUrlOf(request.hostname() ?? '')
        const sitemap = await view.render('sitemap', {
            urls: [`${searchUrl}/`, `${searchUrl}/pasang-aplikasi`],
        })

        return response.header('Content-Type', 'application/xml; charset=UTF-8').send(sitemap)
    }
}

import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import WebSearcher from '#services/WebSearcher'
import { isWebSearchBlocked } from '#services/blockedKeywords'
import { HIGHLIGHT_END, HIGHLIGHT_START } from '#services/SearchService'
import { searchMessages, webResultsValidator } from '#validators/searchValidator'
import { success } from '#support/apiResponse'

@inject()
export default class WebResultsController {
    constructor(private webSearcher: WebSearcher) {}

    /**
     * Hasil web luar untuk kata kunci yang tidak ditemukan di carikan.id. is_available false
     * berarti fitur dimatikan di server, sehingga halaman tidak perlu menampilkan bagian ini.
     */
    async index(ctx: HttpContext) {
        const input = await ctx.request.validateUsing(webResultsValidator, {
            messagesProvider: searchMessages(),
        })
        const highlight = { start: HIGHLIGHT_START, end: HIGHLIGHT_END }

        // Halaman hasil sudah tidak meminta hasil web untuk kata blokir; ini menahan pemanggil API langsung.
        if (await isWebSearchBlocked([input.q])) {
            return success(ctx, 'Hasil web tidak ditampilkan untuk kata kunci ini', {
                items: [],
                is_available: true,
                is_blocked: true,
                highlight,
            })
        }

        const outcome = await this.webSearcher.search(input.q)

        return success(ctx, 'Hasil web berhasil diambil', {
            // Ikon dicari terpisah per situs (lihat SiteIconsController) agar hasil web tidak menunggu.
            items: outcome.results.map((result) => ({
                ...result,
                logo_url: `/api/v1/site-icons/${encodeURIComponent(result.host)}`,
            })),
            is_available: outcome.isAvailable,
            is_blocked: false,
            highlight,
        })
    }
}

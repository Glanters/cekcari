import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import WebSearcher from '#services/WebSearcher'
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
        const outcome = await this.webSearcher.search(input.q)

        return success(ctx, 'Hasil web berhasil diambil', {
            items: outcome.results,
            is_available: outcome.isAvailable,
            highlight: { start: HIGHLIGHT_START, end: HIGHLIGHT_END },
        })
    }
}

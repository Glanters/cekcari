import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import SearchService, { HIGHLIGHT_END, HIGHLIGHT_START } from '#services/SearchService'
import VisitTracker from '#services/VisitTracker'
import { isWebSearchBlocked } from '#services/blockedKeywords'
import { presentSearchHit } from '#presenters/searchResultPresenter'
import {
    DEFAULT_PER_PAGE,
    searchMessages,
    searchResultsValidator,
} from '#validators/searchValidator'
import { paginated } from '#support/apiResponse'

@inject()
export default class SearchResultsController {
    constructor(
        private searchService: SearchService,
        private tracker: VisitTracker
    ) {}

    async index(ctx: HttpContext) {
        const input = await ctx.request.validateUsing(searchResultsValidator, {
            messagesProvider: searchMessages(),
        })

        const outcome = await this.searchService.search(
            input.q,
            input.page ?? 1,
            input.per_page ?? DEFAULT_PER_PAGE,
            input.seed ?? null,
            { allowCorrection: input.exact !== true }
        )

        // Hanya halaman pertama yang dihitung, supaya pindah halaman hasil tidak menambah jumlah pencarian.
        if ((input.page ?? 1) === 1) {
            await this.recordSearch(
                input.q,
                outcome.isFuzzy || (outcome.pagination.total === 0 && !outcome.promoted)
            )
        }

        return paginated(
            ctx,
            'Hasil pencarian berhasil diambil',
            outcome.hits.map(presentSearchHit),
            outcome.pagination,
            {
                promoted: outcome.promoted ? presentSearchHit(outcome.promoted) : null,
                is_fuzzy: outcome.isFuzzy,
                is_partial: outcome.isPartial,
                corrected_query: outcome.correctedQuery,
                // false untuk kata blokir: halaman hasil tidak meminta hasil web OpenSERP.
                allows_web_results: !(await isWebSearchBlocked([input.q, outcome.correctedQuery])),
                highlight: { start: HIGHLIGHT_START, end: HIGHLIGHT_END },
            }
        )
    }

    // Statistik hanya pelengkap: bila gagal dicatat, pengunjung tetap mendapat hasil pencariannya.
    private async recordSearch(keyword: string, isUnmatched: boolean) {
        try {
            await this.tracker.recordSearch(keyword, isUnmatched)
        } catch (error) {
            logger.warn({ err: error }, 'Statistik kata kunci gagal dicatat')
        }
    }
}

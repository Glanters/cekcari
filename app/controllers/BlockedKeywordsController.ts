import type { HttpContext } from '@adonisjs/core/http'
import BlockedKeyword from '#models/BlockedKeyword'
import { PERMISSIONS, authorize } from '#services/permissions'
import { presentBlockedKeyword } from '#presenters/blockedKeywordPresenter'
import { paginated, paginationMeta, paginationOf, success } from '#support/apiResponse'
import { containsPattern } from '#support/likePattern'
import {
    blockedKeywordIndexValidator,
    storeBlockedKeywordValidator,
} from '#validators/blockedKeywordValidator'

/**
 * Kata blokir: pencarian yang memuat kata ini hanya menampilkan situs carikan.id, tanpa hasil web OpenSERP.
 */
export default class BlockedKeywordsController {
    async index(ctx: HttpContext) {
        await authorize(ctx.auth.getUserOrFail(), PERMISSIONS.manageBlockedKeywords)

        const { q } = await ctx.request.validateUsing(blockedKeywordIndexValidator)
        const { page, perPage } = paginationOf(ctx)
        const query = BlockedKeyword.query()

        if (q) {
            query.whereILike('phrase', containsPattern(q))
        }

        const paginator = await query
            .orderBy('created_at', 'desc')
            .orderBy('id', 'desc')
            .paginate(page, perPage)

        return paginated(
            ctx,
            'Kata blokir berhasil diambil',
            paginator.all().map(presentBlockedKeyword),
            paginationMeta(paginator)
        )
    }

    async store(ctx: HttpContext) {
        const admin = ctx.auth.getUserOrFail()
        await authorize(admin, PERMISSIONS.manageBlockedKeywords)

        const { phrase } = await ctx.request.validateUsing(storeBlockedKeywordValidator)
        const keyword = await BlockedKeyword.create({
            phrase,
            createdBy: admin.id,
            updatedBy: admin.id,
        })

        return success(
            ctx,
            `“${keyword.phrase}” ditambahkan ke kata blokir`,
            presentBlockedKeyword(keyword),
            201
        )
    }

    async destroy(ctx: HttpContext) {
        await authorize(ctx.auth.getUserOrFail(), PERMISSIONS.manageBlockedKeywords)

        const keyword = await BlockedKeyword.findOrFail(ctx.params.id)
        await keyword.delete()

        return success(ctx, `“${keyword.phrase}” dihapus dari kata blokir`)
    }
}

import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import Site from '#models/Site'
import type User from '#models/user'
import { presentSite } from '#presenters/sitePresenter'
import { PERMISSIONS, authorize, hasPermission } from '#services/permissions'
import SiteService from '#services/SiteService'
import { paginated, paginationMeta, paginationOf, success } from '#support/apiResponse'
import { containsPattern } from '#support/likePattern'
import { saveSiteValidator, siteIndexValidator } from '#validators/siteValidator'

function siteQuery() {
    return Site.query()
        .withScopes((scopes) => scopes.active())
        .preload('members', (members) => members.orderBy('name'))
        .withCount('domains', (domains) => domains.whereNull('deleted_at'))
}

/**
 * Situs (grup link). Superadmin (sites.manage) melihat dan mengelola semua situs; member hanya
 * melihat situs yang dibagikan kepadanya, misalnya untuk memilih situs saat menambah link.
 */
@inject()
export default class SitesController {
    constructor(private readonly siteService: SiteService) {}

    async index(ctx: HttpContext) {
        const viewer = ctx.auth.getUserOrFail()
        const { q } = await ctx.request.validateUsing(siteIndexValidator)
        const { page, perPage } = paginationOf(ctx)
        const canManageSites = await hasPermission(viewer, PERMISSIONS.manageSites)
        const keyword = q ?? ''

        const paginator = await siteQuery()
            .if(!canManageSites, (query) =>
                query.whereHas('members', (members) => members.where('users.id', viewer.id))
            )
            .if(keyword !== '', (query) => query.whereILike('name', containsPattern(keyword)))
            .orderBy('name')
            .orderBy('id')
            .paginate(page, perPage)

        return paginated(
            ctx,
            'Data situs berhasil diambil',
            paginator.all().map((site) => presentSite(site, canManageSites)),
            paginationMeta(paginator),
            { can_manage: canManageSites }
        )
    }

    async store(ctx: HttpContext) {
        const actor = ctx.auth.getUserOrFail()
        await authorize(actor, PERMISSIONS.manageSites)

        const { name, user_ids: memberIds } = await ctx.request.validateUsing(saveSiteValidator, {
            meta: { siteId: null },
        })
        const site = await this.siteService.create(actor, { name, memberIds })

        return success(ctx, 'Situs berhasil dibuat', await this.present(site.id, actor), 201)
    }

    async update(ctx: HttpContext) {
        const editor = ctx.auth.getUserOrFail()
        await authorize(editor, PERMISSIONS.manageSites)

        const site = await siteQuery().where('sites.id', ctx.params.id).firstOrFail()
        const { name, user_ids: memberIds } = await ctx.request.validateUsing(saveSiteValidator, {
            meta: { siteId: site.id },
        })

        await this.siteService.update(site, editor, { name, memberIds })

        return success(ctx, 'Situs berhasil diperbarui', await this.present(site.id, editor))
    }

    async destroy(ctx: HttpContext) {
        const editor = ctx.auth.getUserOrFail()
        await authorize(editor, PERMISSIONS.manageSites)

        const site = await siteQuery().where('sites.id', ctx.params.id).firstOrFail()
        await this.siteService.delete(site, editor)

        return success(ctx, 'Situs berhasil dihapus')
    }

    private async present(siteId: number, viewer: User) {
        const site = await siteQuery().where('sites.id', siteId).firstOrFail()

        return presentSite(site, await hasPermission(viewer, PERMISSIONS.manageSites))
    }
}

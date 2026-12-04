import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { RemoteFetchException } from '#exceptions/RemoteFetchException'
import { presentPanelDomain, presentPanelDomainById } from '#presenters/panelDomainPresenter'
import {
    authorizeDomainManagement,
    authorizeDomainView,
    canManageDomain,
    findPanelDomain,
    memberSiteIds,
    panelDomainQuery,
    whereAccessibleTo,
} from '#services/domainAccess'
import DomainService from '#services/DomainService'
import { PERMISSIONS, authorize, hasPermission } from '#services/permissions'
import { failure, paginated, paginationMeta, paginationOf, success } from '#support/apiResponse'
import { containsPattern } from '#support/likePattern'
import {
    domainIndexValidator,
    prepareSiteUrl,
    storeDomainValidator,
    updateDomainValidator,
} from '#validators/domainValidator'

function isFilled(value: unknown): boolean {
    return value !== undefined && value !== null && value !== ''
}

// Situs yang tidak bisa dibaca diperlakukan sebagai isian link yang belum benar.
function siteUnreachable(ctx: HttpContext, exception: RemoteFetchException) {
    return failure(ctx, exception.message, { url: [exception.message] }, 422)
}

@inject()
export default class DomainsController {
    constructor(private readonly domainService: DomainService) {}

    /**
     * Member melihat link di situs yang dibagikan kepadanya (dan link lamanya sendiri yang belum
     * punya situs). Pengguna dengan izin domains.view_all (superadmin) melihat link semua member,
     * kecuali meminta owner=mine; user_id menyaring satu member, site_id menyaring satu situs, dan
     * nawala_status=blocked hanya menampilkan link yang terdaftar di Nawala (tidak tampil di pencarian).
     */
    async index(ctx: HttpContext) {
        const viewer = ctx.auth.getUserOrFail()
        const {
            q,
            owner,
            user_id: ownerId,
            site_id: siteId,
            nawala_status: nawalaStatus,
        } = await ctx.request.validateUsing(domainIndexValidator)
        const { page, perPage } = paginationOf(ctx)
        const keyword = q ?? ''
        const canViewAll = await hasPermission(viewer, PERMISSIONS.viewAllDomains)
        const canManageAll = await hasPermission(viewer, PERMISSIONS.manageAllDomains)
        const isListingAllOwners = canViewAll && owner !== 'mine'

        const paginator = await panelDomainQuery()
            .if(!isListingAllOwners, (query) => whereAccessibleTo(query, viewer))
            .if(isListingAllOwners && ownerId !== undefined, (query) =>
                query.where('domains.user_id', ownerId as number)
            )
            .if(siteId !== undefined, (query) => query.where('domains.site_id', siteId as number))
            .if(nawalaStatus !== undefined, (query) =>
                query.where('domains.nawala_status', nawalaStatus as string)
            )
            .if(keyword !== '', (query) =>
                query.where((match) =>
                    match
                        .whereILike('domains.title', containsPattern(keyword))
                        .orWhereILike('domains.url', containsPattern(keyword))
                )
            )
            .orderBy('domains.created_at', 'desc')
            .orderBy('domains.id', 'desc')
            .paginate(page, perPage)

        // Semua link di daftar non-superadmin memang boleh dikelola; di daftar semua member,
        // superadmin tanpa domains.manage_all hanya mengelola yang juga lolos aturan member.
        const accessibleSiteIds = new Set(await memberSiteIds(viewer))
        const items = paginator
            .all()
            .map((domain) =>
                presentPanelDomain(
                    domain,
                    canManageAll ||
                        !isListingAllOwners ||
                        (domain.siteId === null
                            ? domain.userId === viewer.id
                            : accessibleSiteIds.has(Number(domain.siteId)))
                )
            )

        return paginated(ctx, 'Data domain berhasil diambil', items, paginationMeta(paginator))
    }

    /**
     * Member wajib memilih salah satu situs yang dibagikan kepadanya; link menjadi miliknya.
     * Superadmin (domains.manage_all) boleh memilih situs mana pun atau tanpa situs, dan dengan
     * user_id mendaftarkan link atas nama member aktif tersebut.
     */
    async store(ctx: HttpContext) {
        const actor = ctx.auth.getUserOrFail()
        const requestedOwnerId = ctx.request.input('user_id')
        const hasRequestedOwner = isFilled(requestedOwnerId)

        // Hak akses diperiksa sebelum isian, supaya permintaan terlarang selalu dijawab 403.
        if (hasRequestedOwner) {
            await authorize(actor, PERMISSIONS.manageAllDomains)
        }

        const canManageAll = await hasPermission(actor, PERMISSIONS.manageAllDomains)
        const requestedSiteId = ctx.request.input('site_id')

        if (!canManageAll && !isFilled(requestedSiteId)) {
            const sharedSiteIds = await memberSiteIds(actor)
            const message =
                sharedSiteIds.length === 0
                    ? 'Belum ada situs yang dibagikan kepada Anda. Minta superadmin membagikan situs.'
                    : 'Pilih situs tempat link ini ditambahkan.'

            return failure(ctx, message, { site_id: [message] }, 422)
        }

        const ruleOwnerId =
            hasRequestedOwner && Number.isInteger(Number(requestedOwnerId))
                ? Number(requestedOwnerId)
                : actor.id
        const {
            url,
            user_id: ownerId,
            site_id: siteId,
        } = await ctx.request.validateUsing(storeDomainValidator, {
            data: {
                user_id: hasRequestedOwner ? requestedOwnerId : undefined,
                site_id: isFilled(requestedSiteId) ? requestedSiteId : undefined,
                url: prepareSiteUrl(ctx.request.input('url')),
            },
            meta: {
                ownerId: ruleOwnerId,
                domainId: null,
                siteMemberId: canManageAll ? null : actor.id,
            },
        })

        try {
            const domain = await this.domainService.create(
                actor,
                url,
                ownerId ?? actor.id,
                siteId ?? null
            )

            return success(
                ctx,
                'Domain berhasil ditambahkan',
                await presentPanelDomainById(domain.id, actor),
                201
            )
        } catch (error) {
            if (error instanceof RemoteFetchException) {
                return siteUnreachable(ctx, error)
            }

            throw error
        }
    }

    async show(ctx: HttpContext) {
        const viewer = ctx.auth.getUserOrFail()
        const domain = await findPanelDomain(ctx.params.id)

        await authorizeDomainView(viewer, domain)

        return success(
            ctx,
            'Data domain berhasil diambil',
            presentPanelDomain(domain, await canManageDomain(viewer, domain))
        )
    }

    async update(ctx: HttpContext) {
        const editor = ctx.auth.getUserOrFail()
        const domain = await findPanelDomain(ctx.params.id)

        await authorizeDomainManagement(editor, domain)

        const { url } = await ctx.request.validateUsing(updateDomainValidator, {
            data: { url: prepareSiteUrl(ctx.request.input('url')) },
            meta: { ownerId: domain.userId, domainId: domain.id, siteMemberId: null },
        })

        try {
            await this.domainService.update(domain, editor, url)
        } catch (error) {
            if (error instanceof RemoteFetchException) {
                return siteUnreachable(ctx, error)
            }

            throw error
        }

        return success(
            ctx,
            'Domain berhasil diperbarui',
            await presentPanelDomainById(domain.id, editor)
        )
    }

    async destroy(ctx: HttpContext) {
        const editor = ctx.auth.getUserOrFail()
        const domain = await findPanelDomain(ctx.params.id)

        await authorizeDomainManagement(editor, domain)
        await this.domainService.delete(domain, editor)

        return success(ctx, 'Domain berhasil dihapus')
    }
}

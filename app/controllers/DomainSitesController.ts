import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { presentPanelDomainById } from '#presenters/panelDomainPresenter'
import { findPanelDomain } from '#services/domainAccess'
import DomainService from '#services/DomainService'
import { PERMISSIONS, authorize } from '#services/permissions'
import { success } from '#support/apiResponse'
import { domainSiteValidator } from '#validators/domainValidator'

/**
 * Memasukkan link ke situs (mis. link lama yang belum punya situs) atau memindahkannya ke situs lain.
 * Hanya pengelola situs (superadmin), karena perubahan ini menentukan member mana yang boleh mengelola link.
 */
@inject()
export default class DomainSitesController {
    constructor(private readonly domainService: DomainService) {}

    async update(ctx: HttpContext) {
        const editor = ctx.auth.getUserOrFail()
        await authorize(editor, PERMISSIONS.manageSites)

        const domain = await findPanelDomain(ctx.params.id)
        const { site_id: siteId } = await ctx.request.validateUsing(domainSiteValidator, {
            meta: { siteMemberId: null },
        })

        await this.domainService.moveToSite(domain, editor, siteId)

        return success(
            ctx,
            siteId === null ? 'Link dilepas dari situs' : 'Link dipindahkan ke situs',
            await presentPanelDomainById(domain.id, editor)
        )
    }
}

import type { HttpContext } from '@adonisjs/core/http'
import {
    integrationTokenInfo,
    issueIntegrationToken,
    revokeIntegrationToken,
} from '#services/integrationToken'
import { PERMISSIONS, authorize } from '#services/permissions'
import { success } from '#support/apiResponse'

/**
 * Token integrasi untuk aplikasi lain (mis. Aduan), diatur superadmin di menu Keamanan.
 */
export default class IntegrationTokensController {
    async show(ctx: HttpContext) {
        await authorize(ctx.auth.getUserOrFail(), PERMISSIONS.manageSecurity)

        return success(ctx, 'Token integrasi berhasil diambil', await integrationTokenInfo())
    }

    // Token lengkap hanya ada di jawaban ini; setelahnya hanya 4 karakter terakhir yang bisa dilihat.
    async store(ctx: HttpContext) {
        const admin = ctx.auth.getUserOrFail()
        await authorize(admin, PERMISSIONS.manageSecurity)

        const token = await issueIntegrationToken(admin)

        return success(
            ctx,
            'Token integrasi dibuat. Salin sekarang; token ini tidak akan ditampilkan lagi.',
            { ...(await integrationTokenInfo()), token },
            201
        )
    }

    async destroy(ctx: HttpContext) {
        const admin = ctx.auth.getUserOrFail()
        await authorize(admin, PERMISSIONS.manageSecurity)
        await revokeIntegrationToken(admin)

        return success(ctx, 'Token integrasi dicabut', await integrationTokenInfo())
    }
}

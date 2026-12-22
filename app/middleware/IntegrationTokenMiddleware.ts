import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { isValidIntegrationToken } from '#services/integrationToken'
import { failure } from '#support/apiResponse'

/**
 * Akses mesin-ke-mesin untuk aplikasi lain milik perusahaan: tanpa sesi login, cukup token dari
 * menu Keamanan di header Authorization. Belum ada token berarti integrasi mati.
 */
export default class IntegrationTokenMiddleware {
    async handle(ctx: HttpContext, next: NextFn) {
        const header = ctx.request.header('authorization') ?? ''
        const sent = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : ''

        if (!(await isValidIntegrationToken(sent))) {
            return failure(ctx, 'Token integrasi tidak berlaku.', {}, 401)
        }

        return next()
    }
}

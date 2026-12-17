import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import WebSiteIcons, { HOST_PATTERN } from '#services/WebSiteIcons'
import { failure } from '#support/apiResponse'

// Jawaban di-cache browser supaya ikon yang sama tidak diminta ulang di setiap pencarian.
const FOUND_MAX_AGE_SECONDS = 7 * 24 * 60 * 60
const MISSING_MAX_AGE_SECONDS = 24 * 60 * 60

/**
 * Ikon situs untuk hasil web: dipakai langsung sebagai src <img>, jadi jawabannya pengalihan ke
 * gambar ikon di situs aslinya, atau 404 agar halaman menampilkan huruf pengganti.
 */
@inject()
export default class SiteIconsController {
    constructor(private readonly icons: WebSiteIcons) {}

    async show(ctx: HttpContext) {
        const host = String(ctx.params.host).toLowerCase()

        if (!HOST_PATTERN.test(host)) {
            return failure(ctx, 'Alamat situs tidak valid.', {}, 422)
        }

        let iconUrl: string | null = null

        try {
            iconUrl = await this.icons.iconUrlOf(host)
        } catch (error) {
            // Ikon hanya pelengkap; kegagalan tak terduga cukup dicatat, halaman tetap memakai huruf.
            logger.warn({ host, reason: (error as Error).message }, 'Ikon situs gagal dicari.')
        }

        if (iconUrl === null) {
            ctx.response.header('Cache-Control', `public, max-age=${MISSING_MAX_AGE_SECONDS}`)

            return failure(ctx, 'Ikon situs tidak ditemukan.', {}, 404)
        }

        ctx.response.header('Cache-Control', `public, max-age=${FOUND_MAX_AGE_SECONDS}`)

        return ctx.response.redirect(iconUrl)
    }
}

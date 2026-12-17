import { access } from 'node:fs/promises'
import { inject } from '@adonisjs/core'
import app from '@adonisjs/core/services/app'
import logger from '@adonisjs/core/services/logger'
import type { HttpContext } from '@adonisjs/core/http'
import { androidApp } from '#config/cekcari'
import VisitTracker from '#services/VisitTracker'

const APK_CONTENT_TYPE = 'application/vnd.android.package-archive'

/**
 * Unduhan yang terputus dilanjutkan browser dengan Range dari tengah berkas; itu bukan unduhan baru.
 * HEAD hanya memeriksa berkas tanpa mengunduhnya.
 */
export function isNewDownload(method: string, range: string | undefined): boolean {
    return method === 'GET' && (!range || /^bytes=0-/.test(range.trim()))
}

/**
 * Aplikasi Android carikan.id: unduhan APK langsung dari situs dan Digital Asset Links-nya.
 */
@inject()
export default class AndroidAppsController {
    constructor(private readonly tracker: VisitTracker) {}

    /**
     * /unduh mengunduh APK terbaru. Nama berkasnya tetap, jadi browser harus selalu memeriksa versi baru.
     * Bila APK belum diunggah ke server, pengunjung diarahkan ke cara memasang lewat browser.
     */
    async download({ request, response }: HttpContext) {
        const apkPath = app.publicPath(androidApp.apkFile)

        try {
            await access(apkPath)
        } catch {
            return response.redirect('/pasang-aplikasi')
        }

        if (isNewDownload(request.method(), request.header('range'))) {
            try {
                await this.tracker.recordAppEvent('apk_download', null)
            } catch (error) {
                // Unduhan tetap berjalan walau statistiknya gagal dicatat.
                logger.warn({ err: error }, 'Statistik unduhan APK gagal dicatat')
            }
        }

        response.header('Content-Type', APK_CONTENT_TYPE)
        response.header('Cache-Control', 'no-cache')

        return response.attachment(apkPath, androidApp.downloadName)
    }

    // Membuktikan bahwa aplikasi bertanda tangan kunci ini memang milik carikan.id.
    async assetLinks({ response }: HttpContext) {
        return response.json([
            {
                relation: ['delegate_permission/common.handle_all_urls'],
                target: {
                    namespace: 'android_app',
                    package_name: androidApp.packageName,
                    sha256_cert_fingerprints: androidApp.signingCertFingerprints,
                },
            },
        ])
    }
}

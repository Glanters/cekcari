import { access } from 'node:fs/promises'
import app from '@adonisjs/core/services/app'
import type { HttpContext } from '@adonisjs/core/http'
import { androidApp } from '#config/cekcari'

const APK_CONTENT_TYPE = 'application/vnd.android.package-archive'

/**
 * Aplikasi Android carikan.id: unduhan APK langsung dari situs dan Digital Asset Links-nya.
 */
export default class AndroidAppsController {
    /**
     * /unduh mengunduh APK terbaru. Nama berkasnya tetap, jadi browser harus selalu memeriksa versi baru.
     * Bila APK belum diunggah ke server, pengunjung diarahkan ke cara memasang lewat browser.
     */
    async download({ response }: HttpContext) {
        const apkPath = app.publicPath(androidApp.apkFile)

        try {
            await access(apkPath)
        } catch {
            return response.redirect('/pasang-aplikasi')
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

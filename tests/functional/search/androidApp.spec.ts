import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import limiter from '@adonisjs/limiter/services/main'
import { androidApp } from '#config/cekcari'
import { search } from '#tests/helpers'

test.group('Aplikasi Android', (group) => {
    group.each.setup(() => limiter.clear(['memory']))
    group.each.setup(() => testUtils.db().withGlobalTransaction())

    test('assetlinks.json menyebut paket dan sidik jari sertifikat aplikasi', async ({
        client,
        assert,
    }) => {
        const response = await search(client).get('/.well-known/assetlinks.json')

        response.assertStatus(200)
        assert.include(response.header('content-type'), 'application/json')
        assert.deepEqual(response.body(), [
            {
                relation: ['delegate_permission/common.handle_all_urls'],
                target: {
                    namespace: 'android_app',
                    package_name: androidApp.packageName,
                    sha256_cert_fingerprints: androidApp.signingCertFingerprints,
                },
            },
        ])
    })

    test('/unduh mengunduh APK dengan nama dan jenis berkas yang benar', async ({
        client,
        assert,
    }) => {
        const apkPath = app.publicPath(androidApp.apkFile)
        // APK asli tidak boleh tertimpa; berkas pengganti hanya dibuat bila APK belum ada.
        const isTemporary = !existsSync(apkPath)

        if (isTemporary) {
            await mkdir(dirname(apkPath), { recursive: true })
            await writeFile(apkPath, 'apk uji')
        }

        try {
            const response = await search(client).get('/unduh')

            response.assertStatus(200)
            assert.equal(response.header('content-type'), 'application/vnd.android.package-archive')
            assert.include(response.header('content-disposition'), 'attachment')
            assert.include(response.header('content-disposition'), androidApp.downloadName)
            assert.equal(response.header('cache-control'), 'no-cache')

            // Melanjutkan unduhan yang terputus (Range dari tengah berkas) bukan unduhan baru.
            await search(client).get('/unduh').header('range', 'bytes=0-')
            await search(client).get('/unduh').header('range', 'bytes=3-')

            const downloads = await db.from('app_events').where('event', 'apk_download')
            assert.lengthOf(downloads, 1)
            assert.equal(downloads[0].occurrences, 2)
            assert.equal(downloads[0].visitor_key, '')
        } finally {
            if (isTemporary) {
                await rm(apkPath)
            }
        }
    })
})

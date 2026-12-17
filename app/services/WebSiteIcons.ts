import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import redis from '@adonisjs/redis/services/main'
import { RemoteFetchException } from '#exceptions/RemoteFetchException'
import HtmlExtractor, { type SiteIcons } from '#services/HtmlExtractor'
import RemotePageFetcher from '#services/RemotePageFetcher'
import SiteIconFinder from '#services/SiteIconFinder'

// Naikkan versinya bila cara mencari ikon berubah, supaya simpanan lama tidak terpakai.
const CACHE_KEY_PREFIX = 'site-icons:v1:'
// Ikon situs jarang berganti; situs tanpa ikon dicoba lagi lebih cepat.
const FOUND_CACHE_SECONDS = 30 * 24 * 60 * 60
const MISSING_CACHE_SECONDS = 3 * 24 * 60 * 60
const MISSING = ''

const NO_ICONS: SiteIcons = { faviconUrl: null, touchIconUrl: null }

// Nama host biasa (mis. www.tempo.co); alamat IP dan nama tanpa titik tidak diterima.
export const HOST_PATTERN =
    /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/

/**
 * Ikon situs untuk hasil web (OpenSERP), yang tidak membawa logo seperti situs carikan.id. Ikon dicari
 * dengan cara yang sama seperti logo situs yang didaftarkan (favicon halaman utama, /favicon.ico, lalu
 * apple-touch-icon) dan hanya alamatnya yang disimpan di Redis; gambar tetap dimuat dari situs aslinya.
 */
@inject()
export default class WebSiteIcons {
    constructor(
        private readonly fetcher: RemotePageFetcher,
        private readonly extractor: HtmlExtractor,
        private readonly iconFinder: SiteIconFinder
    ) {}

    async iconUrlOf(host: string): Promise<string | null> {
        const cached = await this.cached(host)

        if (cached !== undefined) {
            return cached
        }

        const iconUrl = await this.find(host)
        await this.store(host, iconUrl)

        return iconUrl
    }

    private async find(host: string): Promise<string | null> {
        const siteUrl = `https://${host}/`

        return this.iconFinder.find(await this.iconsOf(siteUrl), siteUrl)
    }

    // Halaman utama yang tidak bisa dibuka tidak menghentikan pencarian: /favicon.ico tetap dicoba.
    private async iconsOf(siteUrl: string): Promise<SiteIcons> {
        try {
            const page = await this.fetcher.fetch(siteUrl)

            return page.isSuccessful() && page.isHtml()
                ? this.extractor.extract(page.text(), page.url).icons
                : NO_ICONS
        } catch (error) {
            if (!(error instanceof RemoteFetchException)) {
                throw error
            }

            return NO_ICONS
        }
    }

    // undefined = belum pernah dicari; null = sudah dicari dan situs tidak punya ikon.
    private async cached(host: string): Promise<string | null | undefined> {
        try {
            const value = await redis.get(`${CACHE_KEY_PREFIX}${host}`)

            if (value === null) {
                return undefined
            }

            return value === MISSING ? null : value
        } catch (error) {
            logger.warn(
                { reason: (error as Error).message },
                'Simpanan ikon situs tidak dapat dibaca.'
            )

            return undefined
        }
    }

    private async store(host: string, iconUrl: string | null): Promise<void> {
        try {
            await redis.setex(
                `${CACHE_KEY_PREFIX}${host}`,
                iconUrl === null ? MISSING_CACHE_SECONDS : FOUND_CACHE_SECONDS,
                iconUrl ?? MISSING
            )
        } catch (error) {
            logger.warn({ reason: (error as Error).message }, 'Ikon situs tidak dapat disimpan.')
        }
    }
}

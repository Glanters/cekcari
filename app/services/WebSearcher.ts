import { createHash } from 'node:crypto'
import axios from 'axios'
import logger from '@adonisjs/core/services/logger'
import redis from '@adonisjs/redis/services/main'
import { webSearch } from '#config/cekcari'
import NawalaChecker from '#services/NawalaChecker'
import { HIGHLIGHT_END, HIGHLIGHT_START } from '#services/SearchService'

export type WebSearchSettings = {
    // Alamat server OpenSERP milik sendiri, mis. http://127.0.0.1:7000; kosong = fitur mati.
    baseUrl: string
    // Urutan mesin yang dicoba OpenSERP sampai ada yang berhasil, mis. "duckduckgo,bing,google".
    engines: string
    timeoutMs: number
    cacheSeconds: number
}

export type WebSearchRequest = {
    url: string
    query: string
    engines: string
    timeoutMs: number
}

export type WebSearchResponse = { status: number; body: unknown }

// Dipisah supaya test bisa mengganti jaringan tanpa menyentuh logika membaca jawaban.
export type WebSearchTransport = (request: WebSearchRequest) => Promise<WebSearchResponse>

export type WebResultCache = {
    get: (key: string) => Promise<string | null>
    set: (key: string, value: string, seconds: number) => Promise<void>
}

export type WebResult = {
    title: string
    url: string
    host: string
    description: string
}

// isAvailable false berarti fitur dimatikan (alamat OpenSERP kosong), bukan layanan sedang gagal.
export type WebSearchOutcome = { isAvailable: boolean; results: WebResult[] }

const RESULT_LIMIT = 10
// Naikkan versinya bila cara merapikan hasil berubah, supaya simpanan lama tidak ikut tampil.
const CACHE_KEY_PREFIX = 'web-results:v2:'
// Kata yang lebih pendek (mis. "di") terlalu sering muncul untuk disorot.
const MIN_HIGHLIGHT_WORD_LENGTH = 2

const MONTH_NAME = '(?:jan|feb|mar|apr|may|mei|jun|jul|aug|agu|sep|oct|okt|nov|dec|des)[a-z]*\\.?'
// Mesin pencari menempelkan tanggal di depan cuplikan tanpa spasi, mis. "Mar 28, 2025Selain ..."
// atau "1 day agoHarga ...". Tanggal lengkap dan "... ago/lalu" selalu dibuang; kata "Today" dan
// sejenisnya hanya bila langsung menempel ke huruf besar, agar kalimat "Today we ..." tetap utuh.
const LEADING_DATE = new RegExp(
    '^(?:' +
        `${MONTH_NAME} \\d{1,2}, \\d{4}` +
        `|\\d{1,2} ${MONTH_NAME} \\d{4}` +
        '|\\d+ (?:seconds?|minutes?|hours?|days?|weeks?|months?|years?) ago' +
        '|\\d+ (?:detik|menit|jam|hari|minggu|bulan|tahun) (?:yang )?lalu' +
        ')\\s*(?:[-–—·|]\\s*)?',
    'iu'
)
// Tanpa flag i: dengan flag itu \p{Lu} ikut cocok dengan huruf kecil.
const LEADING_DAY_WORD =
    /^(?:[Tt]oday|[Yy]esterday|[Hh]ari ini|[Kk]emarin)(?:\s*[-–—·|]\s*|(?=\p{Lu}))/u

export const openSerpTransport: WebSearchTransport = async ({ url, query, engines, timeoutMs }) => {
    const response = await axios.get<unknown>(url, {
        params: {
            text: query,
            // "any": mesin dicoba berurutan sampai satu berhasil, jadi beban ke mesin lain minimal.
            mode: 'any',
            engines,
            limit: RESULT_LIMIT,
            region: 'ID',
            lang: 'ID',
        },
        headers: { Accept: 'application/json' },
        timeout: timeoutMs,
        validateStatus: () => true,
        maxRedirects: 0,
    })

    return { status: response.status, body: response.data }
}

export const redisWebResultCache: WebResultCache = {
    get: (key) => redis.get(key),
    set: async (key, value, seconds) => {
        await redis.setex(key, seconds, value)
    },
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function settingsFromConfig(): WebSearchSettings {
    return {
        baseUrl: webSearch.openSerpUrl,
        engines: webSearch.engines,
        timeoutMs: webSearch.timeoutMs,
        cacheSeconds: webSearch.cacheSeconds,
    }
}

function cleanText(value: string): string {
    return value
        .replaceAll(HIGHLIGHT_START, '')
        .replaceAll(HIGHLIGHT_END, '')
        .replace(/\s+/gu, ' ')
        .trim()
}

function withoutLeadingDate(snippet: string): string {
    return snippet.replace(LEADING_DATE, '').replace(LEADING_DAY_WORD, '')
}

/**
 * Cuplikan dari OpenSERP berupa teks biasa; kata kunci disorot dengan penanda carikan.id agar
 * tampil sama seperti hasil sendiri. Hanya kata utuh yang disorot, tanpa membedakan huruf besar.
 */
function highlighted(text: string, query: string): string {
    const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])]
        .filter((word) => word.length >= MIN_HIGHLIGHT_WORD_LENGTH)
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))

    if (words.length === 0) {
        return text
    }

    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(${words.join('|')})(?![\\p{L}\\p{N}])`, 'giu')

    return text.replace(pattern, `${HIGHLIGHT_START}$1${HIGHLIGHT_END}`)
}

function webResultOf(entry: unknown, query: string): WebResult | null {
    // Iklan dan kotak khusus (jawaban, video, dsb.) dilewati; hanya hasil biasa yang ditampilkan.
    if (
        !isRecord(entry) ||
        (entry.type !== undefined && entry.type !== 'organic') ||
        typeof entry.title !== 'string' ||
        typeof entry.url !== 'string'
    ) {
        return null
    }

    let url: URL

    try {
        url = new URL(entry.url)
    } catch {
        return null
    }

    const title = cleanText(entry.title)

    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || title === '') {
        return null
    }

    return {
        title,
        url: url.href,
        host: url.hostname.toLowerCase(),
        description:
            typeof entry.snippet === 'string'
                ? highlighted(withoutLeadingDate(cleanText(entry.snippet)), query)
                : '',
    }
}

/**
 * Hasil web dari server OpenSERP sendiri, dipakai saat carikan.id tidak punya situs untuk kata
 * kunci itu. OpenSERP membuka halaman mesin pencari di browser, jadi lambat dan bisa terkena
 * CAPTCHA; karena itu jawaban disimpan sementara di Redis. Situs yang terdaftar di Nawala dibuang,
 * sama seperti hasil carikan.id sendiri.
 */
export default class WebSearcher {
    constructor(
        private readonly settings: WebSearchSettings = settingsFromConfig(),
        private readonly transport: WebSearchTransport = openSerpTransport,
        private readonly cache: WebResultCache = redisWebResultCache,
        private readonly nawalaChecker: NawalaChecker = new NawalaChecker()
    ) {}

    isConfigured(): boolean {
        return /^https?:\/\//iu.test(this.settings.baseUrl)
    }

    async search(query: string): Promise<WebSearchOutcome> {
        if (!this.isConfigured()) {
            return { isAvailable: false, results: [] }
        }

        // Huruf besar dan spasi berlebih tidak mengubah hasil, jadi memakai simpanan yang sama.
        const normalizedQuery = query.replace(/\s+/gu, ' ').trim().toLowerCase()
        const cacheKey =
            CACHE_KEY_PREFIX + createHash('sha256').update(normalizedQuery).digest('hex')
        const cachedResults = await this.cachedResults(cacheKey)

        if (cachedResults !== null) {
            return { isAvailable: true, results: cachedResults }
        }

        const fetchedResults = await this.fetchResults(normalizedQuery)

        if (fetchedResults === null) {
            return { isAvailable: true, results: [] }
        }

        const results = await this.withoutNawalaBlocked(fetchedResults)
        await this.storeResults(cacheKey, results)

        return { isAvailable: true, results }
    }

    private async fetchResults(query: string): Promise<WebResult[] | null> {
        let response: WebSearchResponse

        try {
            response = await this.transport({
                url: `${this.settings.baseUrl.replace(/\/+$/u, '')}/mega/search`,
                query,
                engines: this.settings.engines,
                timeoutMs: this.settings.timeoutMs,
            })
        } catch (error) {
            logger.warn(
                { reason: error instanceof Error ? error.message : String(error) },
                'Pencarian web OpenSERP tidak dapat menghubungi layanan.'
            )

            return null
        }

        const payload = response.body

        if (
            response.status < 200 ||
            response.status >= 300 ||
            !isRecord(payload) ||
            !Array.isArray(payload.results)
        ) {
            // 429 = CAPTCHA atau dibatasi mesin pencari; 502 = semua mesin gagal. Kata kunci
            // pengunjung tidak ikut dicatat.
            const reason =
                isRecord(payload) && typeof payload.error === 'string' ? payload.error : null
            logger.warn(
                { status: response.status, reason },
                'Jawaban pencarian web OpenSERP tidak dapat dipakai.'
            )

            return null
        }

        const seenUrls = new Set<string>()

        return payload.results
            .map((entry) => webResultOf(entry, query))
            .filter((result): result is WebResult => {
                if (result === null || seenUrls.has(result.url)) {
                    return false
                }

                seenUrls.add(result.url)

                return true
            })
    }

    private async withoutNawalaBlocked(results: WebResult[]): Promise<WebResult[]> {
        const statuses = await this.nawalaChecker.checkMany(results.map((result) => result.host))

        return results.filter((result) => statuses.get(result.host) !== 'blocked')
    }

    // Redis yang gagal tidak boleh menggagalkan pencarian; akibatnya hanya permintaan ke OpenSERP bertambah.
    private async cachedResults(cacheKey: string): Promise<WebResult[] | null> {
        try {
            const cached = await this.cache.get(cacheKey)

            return cached === null ? null : (JSON.parse(cached) as WebResult[])
        } catch (error) {
            logger.warn(
                { reason: error instanceof Error ? error.message : String(error) },
                'Simpanan hasil web tidak dapat dibaca.'
            )

            return null
        }
    }

    private async storeResults(cacheKey: string, results: WebResult[]): Promise<void> {
        try {
            await this.cache.set(cacheKey, JSON.stringify(results), this.settings.cacheSeconds)
        } catch (error) {
            logger.warn(
                { reason: error instanceof Error ? error.message : String(error) },
                'Hasil web tidak dapat disimpan sementara.'
            )
        }
    }
}

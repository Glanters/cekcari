import axios from 'axios'
import * as cheerio from 'cheerio'
import type { ComplaintStatus } from '#models/domain'

const SOURCE_URL = 'https://www.aduankonten.id'
// Identitas apa adanya: situs sumber berhak mengenali dan menolak pengecek ini, jadi tidak menyamar sebagai browser.
const USER_AGENT = 'CekCariBot/1.0 (+https://carikan.id)'
// Situs itu kadang baru menjawab setelah lebih dari 30 detik.
const TIMEOUT_MS = 60_000
// Token dan snapshot halaman depan dipakai ulang agar satu pengecekan cukup satu permintaan.
const HOME_TTL_MS = 10 * 60_000
const DEFAULT_RATE_LIMIT_MS = 2 * 60_000

export type SourceRequest = {
    method: 'GET' | 'POST'
    url: string
    headers: Record<string, string>
    body?: string
    timeoutMs: number
}

export type SourceResponse = {
    status: number
    headers: Record<string, string>
    cookies: string[]
    body: string
}

// Dipisah supaya test bisa mengganti jaringan tanpa menyentuh logika membaca jawaban.
export type SourceTransport = (request: SourceRequest) => Promise<SourceResponse>

export type ComplaintOutcome =
    | { kind: 'checked'; status: ComplaintStatus }
    // Situs menolak pembaca otomatis; tidak ada gunanya mencoba lagi dalam waktu dekat.
    | { kind: 'refused' }
    | { kind: 'rate_limited'; retryAt: Date }
    | { kind: 'unreachable' }
    // Halaman terbuka tetapi jawabannya tidak dikenali. Tidak pernah dianggap bersih.
    | { kind: 'unrecognized' }

type HomeState = { token: string; snapshot: string; cookie: string; loadedAt: number }

export const axiosSourceTransport: SourceTransport = async ({
    method,
    url,
    headers,
    body,
    timeoutMs,
}) => {
    const response = await axios.request<string>({
        method,
        url,
        headers,
        data: body,
        timeout: timeoutMs,
        responseType: 'text',
        transformResponse: (text) => text,
        validateStatus: () => true,
        maxRedirects: 0,
    })
    const { 'set-cookie': cookies = [], ...otherHeaders } = response.headers as Record<
        string,
        string
    > & { 'set-cookie'?: string[] }

    return { status: response.status, headers: otherHeaders, cookies, body: response.data ?? '' }
}

function componentNameOf(snapshot: string): string | null {
    try {
        return JSON.parse(snapshot).memo?.name ?? null
    } catch {
        return null
    }
}

function homeStateOf(response: SourceResponse, loadedAt: number): HomeState | null {
    const $ = cheerio.load(response.body)
    const token = $('input[name="_token"]').attr('value')
    // Halaman depan memuat beberapa komponen Livewire; hanya "search-site" yang memeriksa alamat.
    const snapshot = $('[wire\\:snapshot]')
        .toArray()
        .map((element) => $(element).attr('wire:snapshot') ?? '')
        .find((candidate) => componentNameOf(candidate) === 'search-site')

    return token && snapshot
        ? {
              token,
              snapshot,
              cookie: response.cookies.map((cookie) => cookie.split(';')[0]).join('; '),
              loadedAt,
          }
        : null
}

/**
 * Arti jawaban formulir: alamat yang belum pernah dilaporkan diarahkan ke formulir laporan baru
 * (tidak pernah diisi di sini), sedangkan yang sudah dilaporkan memunculkan jendela atau halaman blokir.
 */
function statusOf(body: string): ComplaintStatus | null {
    let effects: { redirect?: unknown; html?: unknown; dispatches?: unknown }

    try {
        effects = JSON.parse(body).components?.[0]?.effects ?? {}
    } catch {
        return null
    }

    const redirect = typeof effects.redirect === 'string' ? effects.redirect : ''
    const html = typeof effects.html === 'string' ? effects.html : ''
    const dispatches = JSON.stringify(effects.dispatches ?? [])

    if (redirect.endsWith('/submission/submit-form')) {
        return 'clear'
    }

    if (
        redirect.includes('/page/blocked') ||
        html.includes('Sudah ada yang melaporkan') ||
        dispatches.includes('search-site-modal') ||
        dispatches.includes('show-search-modal')
    ) {
        return 'reported'
    }

    return null
}

function retryAtOf(headers: Record<string, string>, now: number): Date {
    const resetAt = Number(headers['x-ratelimit-reset']) * 1000
    const retryAfterMs = Number(headers['retry-after']) * 1000

    if (resetAt > now) {
        return new Date(resetAt)
    }

    return new Date(now + (retryAfterMs > 0 ? retryAfterMs : DEFAULT_RATE_LIMIT_MS))
}

// Jawaban yang menghentikan pengecekan; null berarti halaman bisa dibaca.
function obstacleOf({ status, headers }: SourceResponse): ComplaintOutcome | null {
    if (status === 429) {
        return { kind: 'rate_limited', retryAt: retryAtOf(headers, Date.now()) }
    }

    if (status === 401 || status === 403 || headers['cf-mitigated']) {
        return { kind: 'refused' }
    }

    return status >= 500 ? { kind: 'unreachable' } : null
}

/**
 * Menanyakan ke aduankonten.id apakah sebuah domain sudah pernah dilaporkan. Penolakan dan batas
 * laju dari situs itu dilaporkan apa adanya ke pemanggil, tidak diakali.
 */
export default class ComplaintSource {
    private home: HomeState | null = null

    constructor(private readonly transport: SourceTransport = axiosSourceTransport) {}

    async check(host: string): Promise<ComplaintOutcome> {
        try {
            const outcome = await this.submit(host)

            // Sesi halaman depan kedaluwarsa: dimuat ulang satu kali.
            return outcome === 'expired' ? this.finalOutcomeOf(await this.submit(host)) : outcome
        } catch {
            return { kind: 'unreachable' }
        }
    }

    private finalOutcomeOf(outcome: ComplaintOutcome | 'expired'): ComplaintOutcome {
        return outcome === 'expired' ? { kind: 'unrecognized' } : outcome
    }

    private async submit(host: string): Promise<ComplaintOutcome | 'expired'> {
        if (this.home === null || Date.now() - this.home.loadedAt > HOME_TTL_MS) {
            const response = await this.transport({
                method: 'GET',
                url: `${SOURCE_URL}/`,
                headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html' },
                timeoutMs: TIMEOUT_MS,
            })
            const obstacle = obstacleOf(response)

            if (obstacle !== null) {
                return obstacle
            }

            this.home = homeStateOf(response, Date.now())

            if (this.home === null) {
                return { kind: 'unrecognized' }
            }
        }

        const { token, snapshot, cookie } = this.home
        const response = await this.transport({
            method: 'POST',
            url: `${SOURCE_URL}/livewire/update`,
            headers: {
                'User-Agent': USER_AGENT,
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'X-Livewire': 'true',
                'Cookie': cookie,
            },
            body: JSON.stringify({
                _token: token,
                components: [
                    {
                        snapshot,
                        // Situs itu mencatat domain tanpa "www.".
                        updates: { url: host.replace(/^www\./, '') },
                        calls: [{ path: '', method: 'save', params: [] }],
                    },
                ],
            }),
            timeoutMs: TIMEOUT_MS,
        })

        if (response.status === 419) {
            this.home = null

            return 'expired'
        }

        const obstacle = obstacleOf(response)

        if (obstacle !== null) {
            return obstacle
        }

        const status = response.status === 200 ? statusOf(response.body) : null

        return status === null ? { kind: 'unrecognized' } : { kind: 'checked', status }
    }
}

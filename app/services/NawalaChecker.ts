import axios from 'axios'
import logger from '@adonisjs/core/services/logger'
import { DateTime } from 'luxon'
import { nawala } from '#config/cekcari'
import type Domain from '#models/domain'
import type { NawalaStatus } from '#models/domain'

export type NawalaSettings = {
    apiUrl: string
    apiKey: string
    timeoutMs: number
}

export type NawalaRequest = {
    url: string
    hosts: string[]
    apiKey: string
    timeoutMs: number
}

export type NawalaResponse = { status: number; body: unknown }

// Dipisah supaya test bisa mengganti jaringan tanpa menyentuh logika membaca jawaban.
export type NawalaTransport = (request: NawalaRequest) => Promise<NawalaResponse>

// Sama dengan aturan di API tg-bot: satu host tidak valid membuat seluruh permintaan ditolak (422).
const API_HOSTNAME_PATTERN =
    /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/

export const axiosNawalaTransport: NawalaTransport = async ({ url, hosts, apiKey, timeoutMs }) => {
    const response = await axios.post<unknown>(
        url,
        { domains: hosts },
        {
            headers: { 'Accept': 'application/json', 'X-API-Key': apiKey },
            timeout: timeoutMs,
            validateStatus: () => true,
            // Kunci API ikut terkirim, jadi tidak mengikuti pengalihan ke alamat lain.
            maxRedirects: 0,
        }
    )

    return { status: response.status, body: response.data }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function settingsFromConfig(): NawalaSettings {
    return {
        apiUrl: nawala.apiUrl,
        apiKey: nawala.apiKey?.release() ?? '',
        timeoutMs: nawala.timeoutMs,
    }
}

/**
 * Klien cek Nawala lewat API tg-bot (POST /api/v1/status): "onChange: true" berarti domain
 * terdaftar di Nawala (blokir). Jawaban yang tidak dikenali tidak pernah dianggap aman, supaya
 * kegagalan layanan tidak tampil sebagai situs bersih; host yang tidak terjawab tidak ada di hasil.
 */
export default class NawalaChecker {
    constructor(
        private readonly settings: NawalaSettings = settingsFromConfig(),
        private readonly transport: NawalaTransport = axiosNawalaTransport
    ) {}

    isConfigured(): boolean {
        return (
            this.settings.apiUrl.toLowerCase().startsWith('https://') && this.settings.apiKey !== ''
        )
    }

    async check(host: string): Promise<NawalaStatus | null> {
        const statuses = await this.checkMany([host])

        return statuses.get(host.toLowerCase()) ?? null
    }

    /**
     * Mengecek banyak host dalam satu permintaan. Kunci hasil berupa host huruf kecil;
     * host yang tidak valid untuk API dilewati (tetap belum dicek) agar tidak menggagalkan yang lain.
     */
    async checkMany(hosts: string[]): Promise<Map<string, NawalaStatus>> {
        const statuses = new Map<string, NawalaStatus>()
        const requestedHosts = [
            ...new Set(
                hosts
                    .map((host) => host.toLowerCase())
                    .filter((host) => API_HOSTNAME_PATTERN.test(host))
            ),
        ]

        if (!this.isConfigured() || requestedHosts.length === 0) {
            return statuses
        }

        let response: NawalaResponse

        try {
            response = await this.transport({
                url: this.settings.apiUrl,
                hosts: requestedHosts,
                apiKey: this.settings.apiKey,
                timeoutMs: this.settings.timeoutMs,
            })
        } catch (error) {
            logger.warn(
                { reason: error instanceof Error ? error.message : String(error) },
                'Cek Nawala tidak dapat menghubungi layanan.'
            )

            return statuses
        }

        const payload = response.body
        const isSuccessful =
            response.status >= 200 &&
            response.status < 300 &&
            isRecord(payload) &&
            payload.success === true &&
            Array.isArray(payload.data)

        if (!isSuccessful) {
            // Hanya status HTTP yang dicatat, bukan isi jawaban.
            logger.warn({ status: response.status }, 'Jawaban cek Nawala tidak dikenali.')

            return statuses
        }

        for (const entry of payload.data as unknown[]) {
            if (
                isRecord(entry) &&
                typeof entry.domain === 'string' &&
                typeof entry.onChange === 'boolean'
            ) {
                statuses.set(entry.domain.toLowerCase(), entry.onChange ? 'blocked' : 'safe')
            }
        }

        return statuses
    }

    /**
     * Mencatat hasil cek ke domain. Cek yang gagal tidak mengubah apa pun: status dan waktu
     * cek sebelumnya tetap, sehingga tampilan tidak menyiratkan situs sudah dicek ulang.
     */
    async checkDomain(domain: Domain): Promise<void> {
        const status = await this.check(domain.host)

        if (status === null) {
            return
        }

        domain.merge({ nawalaStatus: status, nawalaCheckedAt: DateTime.now() })
        await domain.save()
    }
}

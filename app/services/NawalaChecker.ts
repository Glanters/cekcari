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
    host: string
    apiKey: string
    timeoutMs: number
}

export type NawalaResponse = { status: number; body: unknown }

// Dipisah supaya test bisa mengganti jaringan tanpa menyentuh logika membaca jawaban.
export type NawalaTransport = (request: NawalaRequest) => Promise<NawalaResponse>

export const axiosNawalaTransport: NawalaTransport = async ({ url, host, apiKey, timeoutMs }) => {
    const response = await axios.post<unknown>(
        url,
        { domains: [host] },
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
 * kegagalan layanan tidak tampil sebagai situs bersih; hasilnya dikembalikan null.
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
        if (!this.isConfigured()) {
            return null
        }

        let response: NawalaResponse

        try {
            response = await this.transport({
                url: this.settings.apiUrl,
                host,
                apiKey: this.settings.apiKey,
                timeoutMs: this.settings.timeoutMs,
            })
        } catch (error) {
            logger.warn(
                { host, reason: error instanceof Error ? error.message : String(error) },
                'Cek Nawala tidak dapat menghubungi layanan.'
            )

            return null
        }

        return this.readStatus(response, host)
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

    private readStatus(response: NawalaResponse, host: string): NawalaStatus | null {
        const payload = response.body
        const items = isRecord(payload) && Array.isArray(payload.data) ? payload.data : []
        const isSuccessful =
            response.status >= 200 &&
            response.status < 300 &&
            isRecord(payload) &&
            payload.success === true
        const item = items.find(
            (entry) => isRecord(entry) && String(entry.domain).toLowerCase() === host.toLowerCase()
        )

        if (!isSuccessful || !isRecord(item) || typeof item.onChange !== 'boolean') {
            // Hanya status HTTP yang dicatat, bukan isi jawaban.
            logger.warn({ host, status: response.status }, 'Jawaban cek Nawala tidak dikenali.')

            return null
        }

        return item.onChange ? 'blocked' : 'safe'
    }
}

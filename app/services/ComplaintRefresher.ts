import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import db from '@adonisjs/lucid/services/db'
import ComplaintRecorder from '#services/ComplaintRecorder'
import ComplaintSource from '#services/ComplaintSource'
import { complaintCheckState, setComplaintCheckState } from '#services/complaintCheckState'

const MINUTE_MS = 60_000
// aduankonten.id membatasi 5 permintaan per menit per IP.
const CHECK_INTERVAL_MS = 15_000
const IDLE_INTERVAL_MS = MINUTE_MS
const RECHECK_AFTER_MS = 60 * MINUTE_MS
const UNREACHABLE_PAUSE_MS = 10 * MINUTE_MS
// Situs yang menolak pembaca otomatis tidak dicoba terus-menerus.
const REFUSED_PAUSE_MS = 6 * 60 * MINUTE_MS

/**
 * Mengecek aduan semua domain satu per satu dari worker antrean, mulai dari yang belum pernah atau
 * paling lama tidak dicek.
 */
@inject()
export default class ComplaintRefresher {
    // Percobaan yang gagal tidak mengubah complaint_checked_at, jadi dicatat di sini agar satu domain
    // yang jawabannya tidak dikenali tidak menahan giliran domain lain.
    private readonly attemptedAt = new Map<string, number>()

    constructor(
        private readonly source: ComplaintSource,
        private readonly recorder: ComplaintRecorder
    ) {}

    /**
     * Menjalankan paling banyak satu pengecekan dan mengembalikan lama jeda sebelum langkah berikutnya.
     */
    async checkNext(): Promise<number> {
        const state = await complaintCheckState()
        const remainingPauseMs = state?.retryAt ? Date.parse(state.retryAt) - Date.now() : 0

        if (remainingPauseMs > 0) {
            return remainingPauseMs
        }

        const host = await this.nextHost()

        if (host === null) {
            return IDLE_INTERVAL_MS
        }

        this.attemptedAt.set(host, Date.now())
        const outcome = await this.source.check(host)

        switch (outcome.kind) {
            case 'checked':
                await this.recorder.record(host, outcome.status)
                await setComplaintCheckState({ condition: 'running', retryAt: null })

                return CHECK_INTERVAL_MS
            case 'unrecognized':
                logger.warn({ host }, 'Jawaban cek aduan tidak dikenali.')
                await setComplaintCheckState({ condition: 'unrecognized', retryAt: null })

                return CHECK_INTERVAL_MS
            case 'rate_limited':
                return this.pause(host, 'rate_limited', outcome.retryAt.getTime() - Date.now())
            case 'refused':
                return this.pause(host, 'refused', REFUSED_PAUSE_MS)
            case 'unreachable':
                return this.pause(host, 'unreachable', UNREACHABLE_PAUSE_MS)
        }
    }

    private async pause(
        host: string,
        condition: 'refused' | 'rate_limited' | 'unreachable',
        durationMs: number
    ): Promise<number> {
        // Bukan salah domainnya, jadi giliran domain ini diulang setelah jeda.
        this.attemptedAt.delete(host)
        await setComplaintCheckState({
            condition,
            retryAt: new Date(Date.now() + durationMs).toISOString(),
        })
        logger.warn(
            { condition, pauseSeconds: Math.round(durationMs / 1000) },
            'Cek aduan ditunda.'
        )

        return durationMs
    }

    private async nextHost(): Promise<string | null> {
        const recheckBefore = Date.now() - RECHECK_AFTER_MS

        for (const [host, attemptedAt] of this.attemptedAt) {
            if (attemptedAt <= recheckBefore) {
                this.attemptedAt.delete(host)
            }
        }

        const row = await db
            .from('domains')
            .whereNull('deleted_at')
            .whereNotIn('host', [...this.attemptedAt.keys()])
            .where((query) =>
                query
                    .whereNull('complaint_checked_at')
                    .orWhere('complaint_checked_at', '<=', new Date(recheckBefore))
            )
            .select('host')
            .orderByRaw('complaint_checked_at NULLS FIRST, id')
            .first()

        return row?.host ?? null
    }
}

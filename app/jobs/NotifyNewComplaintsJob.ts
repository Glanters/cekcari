import { inject } from '@adonisjs/core'
import { NOTIFY_NEW_COMPLAINTS_JOB } from '#jobs/newComplaintsNoticeDispatch'
import Domain from '#models/domain'
import type { JobPayload } from '#services/queue'
import type { QueueJob } from '#services/QueueWorker'
import TelegramNotifier from '#services/TelegramNotifier'

// Batas satu pesan Telegram 4096 karakter; sisanya cukup disebut jumlahnya.
const MAX_LISTED_LINKS = 30

function domainIdsOf(payload: JobPayload): number[] {
    const ids = Array.isArray(payload.domainIds) ? payload.domainIds.map(Number) : []

    if (ids.length === 0 || !ids.every((id) => Number.isInteger(id) && id > 0)) {
        throw new Error(`Payload notifikasi aduan tidak valid: ${JSON.stringify(payload)}`)
    }

    return ids
}

/**
 * Mengabarkan domain yang baru terkena aduan; link lain di domain yang sama ikut dalam pesan yang sama.
 */
@inject()
export default class NotifyNewComplaintsJob implements QueueJob {
    static jobName = NOTIFY_NEW_COMPLAINTS_JOB
    static maxAttempts = 5
    static retryDelaySeconds = 60

    constructor(private readonly notifier: TelegramNotifier) {}

    async handle(payload: JobPayload): Promise<void> {
        const domains = await Domain.query()
            .withScopes((scopes) => scopes.active())
            .whereIn('id', domainIdsOf(payload))
            .where('complaint_status', 'reported')
            .preload('site')
            .orderBy('host')

        // Sementara menunggu antrean, link bisa sudah dihapus atau dikoreksi superadmin.
        if (domains.length === 0) {
            return
        }

        const listed = domains
            .slice(0, MAX_LISTED_LINKS)
            .map((domain) => `• ${domain.host}${domain.site ? ` (${domain.site.name})` : ''}`)
        const unlistedCount = domains.length - listed.length

        await this.notifier.send(
            [
                `🚨 ${domains.length} link baru terdeteksi ada aduan di aduankonten.id`,
                '',
                ...listed,
                ...(unlistedCount > 0 ? [`… dan ${unlistedCount} link lain`] : []),
                '',
                'Lihat menu Aduan di panel carikan.id.',
            ].join('\n')
        )
    }
}

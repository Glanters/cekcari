import { inject } from '@adonisjs/core'
import db from '@adonisjs/lucid/services/db'
import { dispatchNewComplaintsNotice } from '#jobs/newComplaintsNoticeDispatch'
import Domain, { type ComplaintStatus } from '#models/domain'
import TelegramNotifier from '#services/TelegramNotifier'

/**
 * Mencatat hasil cek aduan otomatis. Hasil otomatis dikenali dari complaint_checked_by yang kosong;
 * hasil dari superadmin selalu menyebut pengeceknya.
 */
@inject()
export default class ComplaintRecorder {
    constructor(private readonly notifier: TelegramNotifier) {}

    async record(host: string, status: ComplaintStatus): Promise<void> {
        const canNotify = status === 'reported' && (await this.notifier.isConfigured())

        await db.transaction(async (trx) => {
            const domains = await Domain.query({ client: trx })
                .withScopes((scopes) => scopes.active())
                .where('host', host)
                .orderBy('id')
                .forUpdate()

            // Lewat kueri, bukan domain.save(): updated_at dipakai tanggal publik dan lastmod sitemap.
            await Domain.query({ client: trx })
                .whereIn(
                    'id',
                    domains.map((domain) => domain.id)
                )
                .update({
                    complaint_status: status,
                    complaint_checked_at: new Date(),
                    complaint_checked_by: null,
                })

            const newlyReportedIds = domains
                .filter((domain) => domain.complaintStatus !== 'reported')
                .map((domain) => domain.id)

            // Dicatat dalam transaksi yang sama, supaya notifikasi tidak terkirim untuk hasil yang batal disimpan.
            if (canNotify && newlyReportedIds.length > 0) {
                await dispatchNewComplaintsNotice(newlyReportedIds, trx)
            }
        })
    }
}

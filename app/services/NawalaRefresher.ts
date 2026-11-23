import { inject } from '@adonisjs/core'
import { DateTime } from 'luxon'
import Domain, { NAWALA_STATUSES } from '#models/domain'
import NawalaChecker from '#services/NawalaChecker'

// Cukup kecil agar satu permintaan tetap selesai sebelum batas waktu, juga saat tg-bot harus bertanya ke Kominfo.
const BATCH_SIZE = 50

/**
 * Mengecek ulang Nawala untuk semua domain aktif, terpisah dari crawl: crawl berat dan hanya
 * seminggu sekali, sedangkan status blokir harus cepat terbaca agar domain terblokir segera hilang
 * dari pencarian (dan muncul lagi bila sudah normal).
 */
@inject()
export default class NawalaRefresher {
    constructor(private readonly checker: NawalaChecker) {}

    /**
     * Mengembalikan jumlah domain yang statusnya diperbarui. Kelompok yang gagal dicek dilewati
     * dan tetap memakai hasil sebelumnya.
     */
    async refreshAll(): Promise<number> {
        if (!this.checker.isConfigured()) {
            return 0
        }

        let updatedCount = 0
        let lastId = 0

        while (true) {
            const domains = await Domain.query()
                .withScopes((scopes) => scopes.active())
                .where('id', '>', lastId)
                .orderBy('id')
                .limit(BATCH_SIZE)
                .select('id', 'host')

            if (domains.length === 0) {
                return updatedCount
            }

            lastId = domains[domains.length - 1].id
            updatedCount += await this.refreshBatch(domains.map((domain) => domain.host))
        }
    }

    private async refreshBatch(hosts: string[]): Promise<number> {
        const statuses = await this.checker.checkMany(hosts)
        const checkedAt = DateTime.now().toJSDate()
        let updatedCount = 0

        for (const status of NAWALA_STATUSES) {
            const hostsWithStatus = hosts.filter(
                (host) => statuses.get(host.toLowerCase()) === status
            )

            if (hostsWithStatus.length === 0) {
                continue
            }

            const [affected] = await Domain.query()
                .whereNull('deleted_at')
                .whereIn('host', hostsWithStatus)
                .update({ nawala_status: status, nawala_checked_at: checkedAt })

            updatedCount += Number(affected)
        }

        return updatedCount
    }
}

import { setTimeout as sleep } from 'node:timers/promises'
import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

// Jeda saat antrean kosong sebelum memeriksa lagi.
const IDLE_SLEEP_MS = 3000
// Jeda setelah kesalahan tak terduga (mis. basis data putus) agar log tidak dibanjiri.
const ERROR_SLEEP_MS = 10_000
// Seberapa sering domain yang datanya sudah lebih dari seminggu dicari untuk di-crawl ulang.
const RECRAWL_CHECK_INTERVAL_MS = 60 * 60 * 1000
// Jarak antar pengecekan Nawala semua domain, dihitung dari awal pengecekan sebelumnya.
const NAWALA_CHECK_INTERVAL_MS = 5 * 60 * 1000

export default class QueueWork extends BaseCommand {
    static commandName = 'queue:work'
    static description =
        'Menjalankan pekerjaan antrean PostgreSQL dan menjadwalkan crawl ulang domain yang datanya sudah lama'

    static options: CommandOptions = {
        startApp: true,
        staysAlive: true,
    }

    async run() {
        const { default: QueueWorker } = await import('#services/QueueWorker')
        const { QUEUE_JOBS } = await import('#jobs/registry')
        const { default: DomainService } = await import('#services/DomainService')

        const worker = new QueueWorker(QUEUE_JOBS)
        const { default: NawalaRefresher } = await import('#services/NawalaRefresher')
        const { default: ComplaintRefresher } = await import('#services/ComplaintRefresher')

        const domainService = await this.app.container.make(DomainService)
        const nawalaRefresher = await this.app.container.make(NawalaRefresher)
        const complaintRefresher = await this.app.container.make(ComplaintRefresher)
        let isStopping = false
        let lastRecrawlCheckAt = 0

        const scheduleRecrawlsWhenDue = async () => {
            if (Date.now() - lastRecrawlCheckAt < RECRAWL_CHECK_INTERVAL_MS) {
                return
            }

            lastRecrawlCheckAt = Date.now()
            const scheduledCount = await domainService.scheduleDueRecrawls()

            if (scheduledCount > 0) {
                this.logger.info(`${scheduledCount} domain dijadwalkan untuk crawl ulang.`)
            }
        }

        const loop = async () => {
            while (!isStopping) {
                try {
                    await scheduleRecrawlsWhenDue()
                    const hasProcessedJob = await worker.runNextJob()

                    if (!hasProcessedJob) {
                        await sleep(IDLE_SLEEP_MS)
                    }
                } catch (error) {
                    this.logger.error(
                        `Worker antrean gagal: ${error instanceof Error ? error.message : String(error)}`
                    )
                    await sleep(ERROR_SLEEP_MS)
                }
            }
        }

        const stopSignal = new AbortController()

        const sleepUntilStopped = async (durationMs: number) => {
            try {
                await sleep(durationMs, undefined, { signal: stopSignal.signal })
            } catch (error) {
                if ((error as { name?: string }).name !== 'AbortError') {
                    throw error
                }
            }
        }

        // Berjalan terpisah dari antrean: cek ke API bisa lama dan tidak boleh menahan crawl.
        const refreshNawalaLoop = async () => {
            while (!isStopping) {
                const startedAt = Date.now()

                try {
                    const updatedCount = await nawalaRefresher.refreshAll()

                    if (updatedCount > 0) {
                        this.logger.info(`${updatedCount} domain dicek ulang di Nawala.`)
                    }
                } catch (error) {
                    this.logger.error(
                        `Cek Nawala gagal: ${error instanceof Error ? error.message : String(error)}`
                    )
                }

                await sleepUntilStopped(
                    Math.max(0, NAWALA_CHECK_INTERVAL_MS - (Date.now() - startedAt))
                )
            }
        }

        // Terpisah dari antrean karena jedanya panjang: aduankonten.id membatasi permintaan per menit.
        const refreshComplaintsLoop = async () => {
            while (!isStopping) {
                let pauseMs = ERROR_SLEEP_MS

                try {
                    pauseMs = await complaintRefresher.checkNext()
                } catch (error) {
                    this.logger.error(
                        `Cek aduan gagal: ${error instanceof Error ? error.message : String(error)}`
                    )
                }

                await sleepUntilStopped(pauseMs)
            }
        }

        const running = loop()
        const nawalaRunning = refreshNawalaLoop()
        const complaintsRunning = refreshComplaintsLoop()

        // Pekerjaan yang sedang berjalan diselesaikan dulu sebelum koneksi basis data ditutup.
        this.app.terminating(async () => {
            isStopping = true
            stopSignal.abort()
            await Promise.all([running, nawalaRunning, complaintsRunning])
        })
        this.app.listenIf(!this.app.managedByPm2, 'SIGINT', () => this.app.terminate())
        this.logger.info('Worker antrean berjalan. Tekan Ctrl+C untuk berhenti.')
    }
}

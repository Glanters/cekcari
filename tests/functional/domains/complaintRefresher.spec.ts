import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import NotifyNewComplaintsJob from '#jobs/NotifyNewComplaintsJob'
import { NOTIFY_NEW_COMPLAINTS_JOB } from '#jobs/newComplaintsNoticeDispatch'
import Site from '#models/Site'
import ComplaintRecorder from '#services/ComplaintRecorder'
import ComplaintRefresher from '#services/ComplaintRefresher'
import ComplaintSource, { type ComplaintOutcome } from '#services/ComplaintSource'
import { complaintCheckState } from '#services/complaintCheckState'
import TelegramNotifier from '#services/TelegramNotifier'
import { saveTelegramSettings } from '#services/telegramSettings'
import { createSuperadmin } from '#tests/functional/auth/authHelpers'
import { createDomain } from '#tests/functional/domains/domainHelpers'
import { panel } from '#tests/helpers'

const TELEGRAM = { botToken: `123456:${'a'.repeat(35)}`, chatId: '-100123' }

class FakeComplaintSource extends ComplaintSource {
    checkedHosts: string[] = []

    constructor(private readonly outcomeOf: (host: string) => ComplaintOutcome) {
        super()
    }

    async check(host: string): Promise<ComplaintOutcome> {
        this.checkedHosts.push(host)

        return this.outcomeOf(host)
    }
}

function refresherWith(outcomeOf: (host: string) => ComplaintOutcome) {
    const source = new FakeComplaintSource(outcomeOf)
    const recorder = new ComplaintRecorder(new TelegramNotifier(async () => 200))

    return { source, refresher: new ComplaintRefresher(source, recorder) }
}

async function queuedNoticeDomainIds(): Promise<number[][]> {
    const rows = await db
        .from('queue_jobs')
        .where('name', NOTIFY_NEW_COMPLAINTS_JOB)
        .orderBy('id')
        .select('payload')

    return rows.map((row) => row.payload.domainIds)
}

test.group('Cek aduan otomatis', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())

    test('mendahulukan yang belum dicek, melewati yang baru dicek dan yang dihapus', async ({
        assert,
    }) => {
        const now = DateTime.now()
        await createDomain({ host: 'lama.test', complaintCheckedAt: now.minus({ hours: 5 }) })
        await createDomain({ host: 'baru.test', complaintCheckedAt: now.minus({ minutes: 5 }) })
        await createDomain({ host: 'hapus.test', deletedAt: now })
        await createDomain({ host: 'belum.test' })
        const { source, refresher } = refresherWith(() => ({ kind: 'checked', status: 'clear' }))

        assert.equal(await refresher.checkNext(), 15_000)
        assert.equal(await refresher.checkNext(), 15_000)
        // Tidak ada lagi yang jatuh tempo: menunggu tanpa membuka situs sumber.
        assert.equal(await refresher.checkNext(), 60_000)
        assert.deepEqual(source.checkedHosts, ['belum.test', 'lama.test'])
    })

    test('menyimpan hasil untuk semua link di domain itu tanpa mengubah tanggal pembaruan', async ({
        client,
        assert,
    }) => {
        const superadmin = await createSuperadmin()
        const first = await createDomain({ host: 'lapor.test' })
        const second = await createDomain({
            host: 'lapor.test',
            url: 'https://lapor.test/halaman',
            complaintStatus: 'clear',
            complaintCheckedAt: DateTime.now().minus({ days: 1 }),
            complaintCheckedBy: superadmin.id,
        })
        await db
            .from('domains')
            .whereIn('id', [first.id, second.id])
            .update({ updated_at: '2026-01-15 10:00:00+00' })
        const { refresher } = refresherWith(() => ({ kind: 'checked', status: 'reported' }))

        await refresher.checkNext()

        for (const domain of [first, second]) {
            await domain.refresh()
            assert.equal(domain.complaintStatus, 'reported')
            assert.isNull(domain.complaintCheckedBy)
            assert.equal(domain.updatedAt.toUTC().toISODate(), '2026-01-15')
        }

        const list = await panel(client).get('/api/v1/domain-complaints').loginAs(superadmin)
        assert.equal(list.body().data.automatic_check.condition, 'running')
        assert.isNull(list.body().data.automatic_check.retry_at)
        assert.isNotNull(list.body().data.automatic_check.last_checked_at)
    })

    test('berhenti lama saat situs sumber menolak, juga setelah worker dimulai ulang', async ({
        client,
        assert,
    }) => {
        const superadmin = await createSuperadmin()
        const domain = await createDomain({ host: 'tolak.test', complaintStatus: 'clear' })
        const { source, refresher } = refresherWith(() => ({ kind: 'refused' }))

        assert.equal(await refresher.checkNext(), 6 * 60 * 60_000)
        assert.isAbove(await refresher.checkNext(), 5 * 60 * 60_000)
        assert.lengthOf(source.checkedHosts, 1)

        const restarted = refresherWith(() => ({ kind: 'checked', status: 'clear' }))
        assert.isAbove(await restarted.refresher.checkNext(), 5 * 60 * 60_000)
        assert.isEmpty(restarted.source.checkedHosts)

        // Status lama dan waktu ceknya tidak berubah: link tidak boleh terlihat baru dicek.
        await domain.refresh()
        assert.equal(domain.complaintStatus, 'clear')
        assert.isNull(domain.complaintCheckedAt)

        const list = await panel(client).get('/api/v1/domain-complaints').loginAs(superadmin)
        assert.equal(list.body().data.automatic_check.condition, 'refused')
        assert.isNotNull(list.body().data.automatic_check.retry_at)
    })

    test('menunggu sampai batas laju dibuka, dan lebih singkat saat situs terganggu', async ({
        assert,
    }) => {
        await createDomain({ host: 'laju.test' })
        const limited = refresherWith(() => ({
            kind: 'rate_limited',
            retryAt: new Date(Date.now() + 90_000),
        }))
        const pauseMs = await limited.refresher.checkNext()
        assert.isAtMost(pauseMs, 90_000)
        assert.isAbove(pauseMs, 80_000)

        await db.from('app_settings').where('key', 'complaints.automatic_check').delete()
        const offline = refresherWith(() => ({ kind: 'unreachable' }))
        assert.equal(await offline.refresher.checkNext(), 10 * 60_000)
        const state = await complaintCheckState()
        assert.equal(state?.condition, 'unreachable')
    })

    test('jawaban yang tidak dikenali tidak menahan giliran domain lain', async ({ assert }) => {
        const strange = await createDomain({ host: 'aneh.test' })
        const normal = await createDomain({ host: 'biasa.test' })
        const { source, refresher } = refresherWith((host) =>
            host === 'aneh.test' ? { kind: 'unrecognized' } : { kind: 'checked', status: 'clear' }
        )

        await refresher.checkNext()
        await refresher.checkNext()

        assert.deepEqual(source.checkedHosts, ['aneh.test', 'biasa.test'])
        await strange.refresh()
        await normal.refresh()
        assert.isNull(strange.complaintStatus)
        assert.equal(normal.complaintStatus, 'clear')
    })

    test('hanya aduan baru yang dikabarkan, dan hanya bila Telegram sudah diisi', async ({
        assert,
    }) => {
        const superadmin = await createSuperadmin()
        const silent = await createDomain({ host: 'a-sunyi.test' })
        const { refresher } = refresherWith(() => ({ kind: 'checked', status: 'reported' }))
        await refresher.checkNext()
        await silent.refresh()
        assert.equal(silent.complaintStatus, 'reported')
        assert.isEmpty(await queuedNoticeDomainIds())

        await saveTelegramSettings(TELEGRAM, superadmin)
        const fresh = await createDomain({ host: 'b-baru.test' })
        await createDomain({ host: 'c-lama.test', complaintStatus: 'reported' })
        await refresher.checkNext()
        await refresher.checkNext()
        assert.deepEqual(await queuedNoticeDomainIds(), [[fresh.id]])
    })

    test('notifikasi menyebut link yang masih terkena aduan saja', async ({ assert }) => {
        await saveTelegramSettings(TELEGRAM, await createSuperadmin())
        const site = await Site.create({ name: 'Merek Uji' })
        const reported = await createDomain({
            host: 'lapor.test',
            complaintStatus: 'reported',
            siteId: site.id,
        })
        const corrected = await createDomain({ host: 'dikoreksi.test', complaintStatus: 'clear' })
        const sentTexts: string[] = []
        const job = new NotifyNewComplaintsJob(
            new TelegramNotifier(async ({ text }) => {
                sentTexts.push(text)

                return 200
            })
        )

        await job.handle({ domainIds: [reported.id, corrected.id] })
        await job.handle({ domainIds: [corrected.id] })

        assert.lengthOf(sentTexts, 1)
        assert.include(sentTexts[0], '1 link baru terdeteksi ada aduan')
        assert.include(sentTexts[0], '• lapor.test (Merek Uji)')
        assert.notInclude(sentTexts[0], 'dikoreksi.test')
    })
})

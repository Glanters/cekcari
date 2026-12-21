import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import Domain from '#models/domain'
import Site from '#models/Site'
import { panel } from '#tests/helpers'
import { createSuperadmin, createUser } from '#tests/functional/auth/authHelpers'
import { createDomain } from '#tests/functional/domains/domainHelpers'

type ComplaintItem = { id: number }

function idsOf(body: { data: { items: ComplaintItem[] } }): number[] {
    return body.data.items.map((item) => item.id)
}

test.group('Menu Aduan', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())

    test('superadmin melihat semua link beserta rekapan dan saringannya', async ({
        client,
        assert,
    }) => {
        const superadmin = await createSuperadmin()
        const member = await createUser()
        const site = await Site.create({ name: 'Merek Uji' })
        const reported = await createDomain(
            { host: 'a-lapor.test', complaintStatus: 'reported', siteId: site.id },
            member
        )
        const clear = await createDomain(
            { host: 'b-bersih.test', complaintStatus: 'clear' },
            member
        )
        const blocked = await createDomain(
            { host: 'c-blokir.test', nawalaStatus: 'blocked' },
            member
        )
        const deleted = await createDomain(
            { host: 'd-hapus.test', deletedAt: DateTime.now() },
            member
        )

        const all = await panel(client).get('/api/v1/domain-complaints').loginAs(superadmin)

        all.assertStatus(200)
        // Urut alamat, dan link yang sudah dihapus tidak ikut.
        assert.deepEqual(idsOf(all.body()), [reported.id, clear.id, blocked.id])
        assert.notInclude(idsOf(all.body()), deleted.id)
        assert.deepEqual(all.body().data.summary, {
            total: 3,
            reported: 1,
            clear: 1,
            unchecked: 1,
            nawala_blocked: 1,
        })
        assert.deepInclude(all.body().data.items[0], {
            host: 'a-lapor.test',
            site: { id: site.id, name: 'Merek Uji' },
            nawala_status: null,
            complaint_status: 'reported',
            complaint_checked_by: null,
        })

        for (const [status, expected] of [
            ['reported', [reported.id]],
            ['clear', [clear.id]],
            ['unchecked', [blocked.id]],
            ['nawala_blocked', [blocked.id]],
        ] as const) {
            const filtered = await panel(client)
                .get(`/api/v1/domain-complaints?status=${status}`)
                .loginAs(superadmin)

            assert.deepEqual(idsOf(filtered.body()), [...expected])
            // Rekapan tidak ikut berubah saat tabel disaring per status.
            assert.equal(filtered.body().data.summary.total, 3)
        }

        const bySite = await panel(client)
            .get(`/api/v1/domain-complaints?site_id=${site.id}`)
            .loginAs(superadmin)
        assert.deepEqual(idsOf(bySite.body()), [reported.id])
        assert.deepInclude(bySite.body().data.summary, { total: 1, reported: 1, unchecked: 0 })

        const byKeyword = await panel(client)
            .get('/api/v1/domain-complaints?q=bersih')
            .loginAs(superadmin)
        assert.deepEqual(idsOf(byKeyword.body()), [clear.id])

        const invalid = await panel(client)
            .get('/api/v1/domain-complaints?status=apa')
            .loginAs(superadmin)
        invalid.assertStatus(422)
    })

    test('superadmin mencatat hasil cek aduan tanpa mengubah tanggal pembaruan link', async ({
        client,
        assert,
    }) => {
        const superadmin = await createSuperadmin()
        const domain = await createDomain({ host: 'cek.test' })
        const updatedAt = '2030-01-15 10:00:00+00'
        await db.from('domains').where('id', domain.id).update({ updated_at: updatedAt })

        const response = await panel(client)
            .put(`/api/v1/domains/${domain.id}/complaint`)
            .json({ status: 'reported' })
            .withCsrfToken()
            .loginAs(superadmin)

        response.assertStatus(200)
        assert.equal(response.body().message, 'cek.test ditandai ada aduan')
        assert.deepInclude(response.body().data, {
            id: domain.id,
            complaint_status: 'reported',
            complaint_checked_by: { id: superadmin.id, name: superadmin.name },
        })
        assert.isNotNull(response.body().data.complaint_checked_at)

        const saved = await Domain.findOrFail(domain.id)
        assert.equal(saved.complaintStatus, 'reported')
        assert.equal(saved.complaintCheckedBy, superadmin.id)
        assert.equal(saved.updatedAt.toUTC().toISODate(), '2030-01-15')

        const corrected = await panel(client)
            .put(`/api/v1/domains/${domain.id}/complaint`)
            .json({ status: 'clear' })
            .withCsrfToken()
            .loginAs(superadmin)
        assert.equal(corrected.body().message, 'cek.test ditandai tidak ada aduan')
        assert.equal(corrected.body().data.complaint_status, 'clear')
    })

    test('hasil cek yang tidak dikenal ditolak, dan link yang sudah dihapus tidak ditemukan', async ({
        client,
    }) => {
        const superadmin = await createSuperadmin()
        const domain = await createDomain()
        const deleted = await createDomain({ deletedAt: DateTime.now() })

        const invalid = await panel(client)
            .put(`/api/v1/domains/${domain.id}/complaint`)
            .json({ status: 'mungkin' })
            .withCsrfToken()
            .loginAs(superadmin)
        invalid.assertStatus(422)

        const missing = await panel(client)
            .put(`/api/v1/domains/${deleted.id}/complaint`)
            .json({ status: 'clear' })
            .withCsrfToken()
            .loginAs(superadmin)
        missing.assertStatus(404)
    })

    test('member tidak boleh membuka menu Aduan maupun mencatat hasil cek', async ({
        client,
        assert,
    }) => {
        const member = await createUser()
        const domain = await createDomain({}, member)

        const list = await panel(client).get('/api/v1/domain-complaints').loginAs(member)
        list.assertStatus(403)

        const update = await panel(client)
            .put(`/api/v1/domains/${domain.id}/complaint`)
            .json({ status: 'reported' })
            .withCsrfToken()
            .loginAs(member)
        update.assertStatus(403)
        const unchanged = await Domain.findOrFail(domain.id)
        assert.isNull(unchanged.complaintStatus)

        const guest = await panel(client).get('/api/v1/domain-complaints')
        guest.assertStatus(401)
    })
})

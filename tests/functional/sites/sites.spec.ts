import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import Domain from '#models/domain'
import Site from '#models/Site'
import type User from '#models/user'
import { panel } from '#tests/helpers'
import { createSuperadmin, createUser } from '#tests/functional/auth/authHelpers'
import { createDomain } from '#tests/functional/domains/domainHelpers'
import { fakeDns, fakeRemoteSites, htmlPage, restoreRemoteFakes } from '#tests/fakes/remoteSites'

async function createSite(name: string, members: User[] = []): Promise<Site> {
    const site = await Site.create({ name })
    await site.related('members').attach(members.map((member) => member.id))

    return site
}

test.group('Situs: superadmin membagikan situs ke member', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())

    test('superadmin membuat situs dan membagikannya ke beberapa member', async ({
        client,
        assert,
    }) => {
        const [rina, budi] = [await createUser(), await createUser()]

        const response = await panel(client)
            .post('/api/v1/sites')
            .json({ name: '  Indrabet ', user_ids: [rina.id, budi.id, rina.id] })
            .withCsrfToken()
            .loginAs(await createSuperadmin())

        response.assertStatus(201)
        response.assertBodyContains({ success: true, data: { name: 'Indrabet', domains_count: 0 } })
        assert.sameMembers(
            response.body().data.members.map((member: { id: number }) => member.id),
            [rina.id, budi.id]
        )
    })

    test('menolak nama situs yang sudah dipakai dan member yang belum aktif', async ({
        client,
    }) => {
        await createSite('Indrabet')
        const pending = await createUser({ activatedAt: null })

        const response = await panel(client)
            .post('/api/v1/sites')
            .json({ name: 'INDRABET', user_ids: [pending.id] })
            .withCsrfToken()
            .loginAs(await createSuperadmin())

        response.assertStatus(422)
        response.assertBodyContains({
            errors: {
                name: ['Nama situs ini sudah dipakai.'],
                user_ids: ['Ada member yang tidak ditemukan atau belum aktif.'],
            },
        })
    })

    test('member tidak bisa membuat, mengubah, atau menghapus situs', async ({ client }) => {
        const member = await createUser()
        const site = await createSite('Indrabet', [member])

        const created = await panel(client)
            .post('/api/v1/sites')
            .json({ name: 'Baru', user_ids: [] })
            .withCsrfToken()
            .loginAs(member)
        created.assertStatus(403)

        const updated = await panel(client)
            .put(`/api/v1/sites/${site.id}`)
            .json({ name: 'Ganti', user_ids: [member.id] })
            .withCsrfToken()
            .loginAs(member)
        updated.assertStatus(403)

        const deleted = await panel(client)
            .delete(`/api/v1/sites/${site.id}`)
            .withCsrfToken()
            .loginAs(member)
        deleted.assertStatus(403)
    })

    test('member hanya melihat situs yang dibagikan kepadanya, tanpa email rekannya', async ({
        client,
        assert,
    }) => {
        const [member, colleague] = [await createUser(), await createUser()]
        await createSite('Indrabet', [member, colleague])
        await createSite('Mariatogel', [colleague])

        const response = await panel(client).get('/api/v1/sites').loginAs(member)

        response.assertStatus(200)
        const items = response.body().data.items as {
            name: string
            members: { email: string | null }[]
        }[]
        assert.deepEqual(
            items.map((site) => site.name),
            ['Indrabet']
        )
        assert.isTrue(items[0].members.every((person) => person.email === null))
        response.assertBodyContains({ data: { can_manage: false } })
    })

    test('superadmin mengganti nama dan member situs', async ({ client, assert }) => {
        const [oldMember, newMember] = [await createUser(), await createUser()]
        const site = await createSite('Indrabet', [oldMember])

        const response = await panel(client)
            .put(`/api/v1/sites/${site.id}`)
            .json({ name: 'Indrabet Resmi', user_ids: [newMember.id] })
            .withCsrfToken()
            .loginAs(await createSuperadmin())

        response.assertStatus(200)
        response.assertBodyContains({
            data: { name: 'Indrabet Resmi', members: [{ id: newMember.id }] },
        })
        assert.lengthOf(response.body().data.members, 1)
    })

    test('menghapus situs melepas link di dalamnya kembali ke pemiliknya', async ({
        client,
        assert,
    }) => {
        const owner = await createUser()
        const site = await createSite('Indrabet', [owner])
        const domain = await createDomain({ siteId: site.id }, owner)

        const response = await panel(client)
            .delete(`/api/v1/sites/${site.id}`)
            .withCsrfToken()
            .loginAs(await createSuperadmin())

        response.assertStatus(200)
        await domain.refresh()
        await site.refresh()
        assert.isNull(domain.siteId)
        assert.isNull(domain.deletedAt)
        assert.isNotNull(site.deletedAt)

        const ownView = await panel(client).get(`/api/v1/domains/${domain.id}`).loginAs(owner)
        ownView.assertStatus(200)
    })
})

test.group('Situs: member hanya mengelola link di situs miliknya', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())
    group.each.setup(() => {
        fakeDns()

        return () => restoreRemoteFakes()
    })

    test('member wajib memilih situs saat menambah link', async ({ client }) => {
        const member = await createUser()
        fakeRemoteSites()

        const withoutSites = await panel(client)
            .post('/api/v1/domains')
            .json({ url: 'https://psms.com' })
            .withCsrfToken()
            .loginAs(member)
        withoutSites.assertStatus(422)
        withoutSites.assertBodyContains({
            errors: {
                site_id: [
                    'Belum ada situs yang dibagikan kepada Anda. Minta superadmin membagikan situs.',
                ],
            },
        })

        await createSite('Indrabet', [member])
        const notChosen = await panel(client)
            .post('/api/v1/domains')
            .json({ url: 'https://psms.com' })
            .withCsrfToken()
            .loginAs(member)
        notChosen.assertBodyContains({
            errors: { site_id: ['Pilih situs tempat link ini ditambahkan.'] },
        })
    })

    test('member tidak bisa menambah link ke situs yang tidak dibagikan kepadanya', async ({
        client,
        assert,
    }) => {
        const member = await createUser()
        const otherSite = await createSite('Mariatogel', [await createUser()])
        const sites = fakeRemoteSites()

        const response = await panel(client)
            .post('/api/v1/domains')
            .json({ url: 'https://psms.com', site_id: otherSite.id })
            .withCsrfToken()
            .loginAs(member)

        response.assertStatus(422)
        response.assertBodyContains({
            errors: { site_id: ['Situs tidak ditemukan atau tidak dibagikan kepada Anda.'] },
        })
        assert.deepEqual(sites.sentUrls, [])
    })

    test('member menambah link ke situsnya dan rekan satu situs ikut bisa mengelolanya', async ({
        client,
    }) => {
        const [member, colleague] = [await createUser(), await createUser()]
        const site = await createSite('Indrabet', [member, colleague])
        fakeRemoteSites({
            'https://indrabet.test/favicon.ico': { status: 404 },
            'https://indrabet.test/*': htmlPage('<title>Indrabet</title><body>Halo</body>'),
        })

        const created = await panel(client)
            .post('/api/v1/domains')
            .json({ url: 'https://indrabet.test', site_id: site.id })
            .withCsrfToken()
            .loginAs(member)
        created.assertStatus(201)
        created.assertBodyContains({ data: { site: { id: site.id, name: 'Indrabet' } } })

        const edited = await panel(client)
            .put(`/api/v1/domains/${created.body().data.id}/details`)
            .json({ title: 'Indrabet', description: 'Diubah rekan.', tags: [] })
            .withCsrfToken()
            .loginAs(colleague)
        edited.assertStatus(200)
    })

    test('daftar link member berisi link situsnya dan link lamanya, bukan link situs lain', async ({
        client,
        assert,
    }) => {
        const member = await createUser()
        const stranger = await createUser()
        const ownSite = await createSite('Indrabet', [member])
        const otherSite = await createSite('Mariatogel', [stranger])
        const sharedLink = await createDomain({ siteId: ownSite.id }, stranger)
        const legacyLink = await createDomain({}, member)
        const otherLink = await createDomain({ siteId: otherSite.id }, member)

        const response = await panel(client).get('/api/v1/domains').loginAs(member)

        response.assertStatus(200)
        assert.sameMembers(
            response.body().data.items.map((item: { id: number }) => item.id),
            [sharedLink.id, legacyLink.id]
        )

        // Link yang dibuat member sendiri tetap tertutup bila situsnya tidak lagi dibagikan kepadanya.
        const hidden = await panel(client).get(`/api/v1/domains/${otherLink.id}`).loginAs(member)
        hidden.assertStatus(403)

        const filtered = await panel(client)
            .get('/api/v1/domains')
            .qs({ site_id: ownSite.id })
            .loginAs(member)
        assert.deepEqual(
            filtered.body().data.items.map((item: { id: number }) => item.id),
            [sharedLink.id]
        )
    })

    test('superadmin memindahkan link lama ke situs sehingga member situs itu bisa mengelolanya', async ({
        client,
        assert,
    }) => {
        const [owner, siteMember] = [await createUser(), await createUser()]
        const site = await createSite('Indrabet', [siteMember])
        const domain = await createDomain({}, owner)

        const before = await panel(client).get(`/api/v1/domains/${domain.id}`).loginAs(siteMember)
        before.assertStatus(403)

        const moved = await panel(client)
            .put(`/api/v1/domains/${domain.id}/site`)
            .json({ site_id: site.id })
            .withCsrfToken()
            .loginAs(await createSuperadmin())
        moved.assertStatus(200)
        moved.assertBodyContains({ data: { site: { id: site.id } } })

        const after = await panel(client).get(`/api/v1/domains/${domain.id}`).loginAs(siteMember)
        after.assertStatus(200)
        const ownerView = await panel(client).get(`/api/v1/domains/${domain.id}`).loginAs(owner)
        ownerView.assertStatus(403)

        const memberMove = await panel(client)
            .put(`/api/v1/domains/${domain.id}/site`)
            .json({ site_id: null })
            .withCsrfToken()
            .loginAs(siteMember)
        memberMove.assertStatus(403)
        const unchanged = await Domain.findOrFail(domain.id)
        assert.equal(unchanged.siteId, site.id)
    })

    test('statistik member hanya menghitung link di situsnya', async ({ client, assert }) => {
        const member = await createUser()
        const site = await createSite('Indrabet', [member])
        const sharedLink = await createDomain({ siteId: site.id }, await createUser())
        const foreignLink = await createDomain({}, await createUser())
        const now = new Date()
        await db.table('domain_clicks').multiInsert([
            {
                domain_id: sharedLink.id,
                visitor_key: 'a',
                clicked_at: now,
                created_at: now,
                updated_at: now,
            },
            {
                domain_id: foreignLink.id,
                visitor_key: 'b',
                clicked_at: now,
                created_at: now,
                updated_at: now,
            },
        ])

        const response = await panel(client).get('/api/v1/statistics').loginAs(member)

        response.assertStatus(200)
        // Peringkat klik dikelompokkan per situs; link di situs Indrabet terhitung di situsnya.
        const items = response.body().data.items
        assert.deepEqual(
            items.map((item: { kind: string; id: number }) => [item.kind, item.id]),
            [['site', site.id]]
        )
        assert.equal(items[0].top_link.id, sharedLink.id)
        response.assertBodyContains({ data: { clicks: { total: 1 } } })
    })
})

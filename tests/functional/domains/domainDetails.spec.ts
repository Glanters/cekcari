import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import CrawlDomainJob from '#jobs/CrawlDomainJob'
import type Domain from '#models/domain'
import { panel } from '#tests/helpers'
import { createSuperadmin, createUser } from '#tests/functional/auth/authHelpers'
import { createDomain } from '#tests/functional/domains/domainHelpers'
import { fakeDns, fakeRemoteSites, htmlPage, restoreRemoteFakes } from '#tests/fakes/remoteSites'

async function tagNamesOf(domain: Domain): Promise<string[]> {
    await domain.load('tags', (query) => query.orderBy('domain_tag.id'))

    return domain.tags.map((tag) => tag.name)
}

test.group('Panel domain: mengubah deskripsi dan tag', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())
    group.each.setup(() => {
        fakeDns()

        return () => restoreRemoteFakes()
    })

    test('pemilik mengubah deskripsi dan tag link miliknya', async ({ client, assert }) => {
        const owner = await createUser()
        const domain = await createDomain({}, owner)

        const response = await panel(client)
            .put(`/api/v1/domains/${domain.id}/details`)
            .json({
                title: domain.title,
                description: '  Situs resmi dengan layanan 24 jam.  ',
                tags: ['Togel Online', 'slot', 'togel online'],
            })
            .withCsrfToken()
            .loginAs(owner)

        response.assertStatus(200)
        response.assertBodyContains({
            success: true,
            message: 'Judul, deskripsi, dan tag disimpan',
            data: {
                description: 'Situs resmi dengan layanan 24 jam.',
                tags: ['togel online', 'slot'],
                is_description_edited: true,
                is_tags_edited: true,
            },
        })

        await domain.refresh()
        assert.equal(domain.updatedBy, owner.id)
    })

    test('hanya bagian yang berubah yang ditandai sebagai isian pemilik', async ({ client }) => {
        const owner = await createUser()
        const domain = await createDomain({ description: 'Lama.' }, owner)

        const response = await panel(client)
            .put(`/api/v1/domains/${domain.id}/details`)
            .json({ title: domain.title, description: 'Baru.', tags: [] })
            .withCsrfToken()
            .loginAs(owner)

        response.assertBodyContains({
            data: { description: 'Baru.', is_description_edited: true, is_tags_edited: false },
        })
    })

    test('superadmin boleh mengubah link member, member lain tidak', async ({ client }) => {
        const domain = await createDomain()
        const payload = { title: domain.title, description: 'Diubah.', tags: ['resmi'] }

        const stranger = await panel(client)
            .put(`/api/v1/domains/${domain.id}/details`)
            .json(payload)
            .withCsrfToken()
            .loginAs(await createUser())
        stranger.assertStatus(403)

        const superadmin = await panel(client)
            .put(`/api/v1/domains/${domain.id}/details`)
            .json(payload)
            .withCsrfToken()
            .loginAs(await createSuperadmin())
        superadmin.assertStatus(200)
        superadmin.assertBodyContains({ data: { description: 'Diubah.', tags: ['resmi'] } })
    })

    test('menolak tag yang tidak rapi dan terlalu banyak tag', async ({ client, assert }) => {
        const owner = await createUser()
        const domain = await createDomain({}, owner)

        const badTag = await panel(client)
            .put(`/api/v1/domains/${domain.id}/details`)
            .json({ title: domain.title, description: 'Ok.', tags: ['<script>'] })
            .withCsrfToken()
            .loginAs(owner)
        badTag.assertStatus(422)
        badTag.assertBodyContains({
            errors: { 'tags.0': ['Tag hanya boleh berisi huruf, angka, spasi, dan tanda hubung.'] },
        })

        const tooMany = await panel(client)
            .put(`/api/v1/domains/${domain.id}/details`)
            .json({
                title: domain.title,
                description: 'Ok.',
                tags: Array.from({ length: 11 }, (_, index) => `tag ${index}`),
            })
            .withCsrfToken()
            .loginAs(owner)
        tooMany.assertStatus(422)
        tooMany.assertBodyContains({ errors: { tags: ['Paling banyak 10 tag.'] } })

        await domain.refresh()
        assert.equal(domain.description, 'Deskripsi situs.')
    })

    test('crawl ulang tidak menimpa deskripsi dan tag isian pemilik', async ({
        client,
        assert,
    }) => {
        const owner = await createUser()
        const domain = await createDomain(
            { url: 'https://tokoku.test', host: 'tokoku.test' },
            owner
        )
        await panel(client)
            .put(`/api/v1/domains/${domain.id}/details`)
            .json({
                title: domain.title,
                description: 'Deskripsi pilihan pemilik.',
                tags: ['pilihan'],
            })
            .withCsrfToken()
            .loginAs(owner)
        fakeRemoteSites({
            'https://tokoku.test/robots.txt': { status: 404 },
            'https://tokoku.test/favicon.ico': { status: 404 },
            'https://tokoku.test/*': htmlPage(
                '<title>Tokoku Baru</title><meta name="description" content="Dari situs.">' +
                    '<meta name="keywords" content="otomatis"><body>Isi</body>'
            ),
        })

        const job = await app.container.make(CrawlDomainJob)
        await job.handle({ domainId: domain.id })

        await domain.refresh()
        assert.equal(domain.title, 'Tokoku Baru')
        assert.equal(domain.description, 'Deskripsi pilihan pemilik.')
        assert.deepEqual(await tagNamesOf(domain), ['pilihan'])
    })

    test('crawl menandai link yang menolak bot dan pemilik boleh mengisi judulnya sendiri', async ({
        client,
        assert,
    }) => {
        const owner = await createUser()
        const domain = await createDomain(
            {
                url: 'https://heylink.me/mancingduit333',
                host: 'heylink.me',
                title: 'mancingduit333',
                crawlStatus: 'pending',
            },
            owner
        )
        fakeRemoteSites({
            'https://heylink.me/mancingduit333': { status: 403, body: 'Just a moment...' },
        })

        const job = await app.container.make(CrawlDomainJob)
        await job.handle({ domainId: domain.id })

        await domain.refresh()
        assert.equal(domain.crawlStatus, 'bot_blocked')
        assert.equal(domain.title, 'mancingduit333')

        const response = await panel(client)
            .put(`/api/v1/domains/${domain.id}/details`)
            .json({
                title: '  Mancing Duit Official  ',
                description: 'Kumpulan link resmi.',
                tags: [],
            })
            .withCsrfToken()
            .loginAs(owner)

        response.assertStatus(200)
        response.assertBodyContains({
            data: { title: 'Mancing Duit Official', crawl_status: 'bot_blocked' },
        })
    })

    test('pemilik mengubah judul link biasa dan crawl ulang tidak menimpanya', async ({
        client,
        assert,
    }) => {
        const owner = await createUser()
        const domain = await createDomain(
            {
                url: 'https://tokoku.test',
                host: 'tokoku.test',
                title: 'Judul dari situs',
                crawlStatus: 'done',
            },
            owner
        )

        const response = await panel(client)
            .put(`/api/v1/domains/${domain.id}/details`)
            .json({ title: '  Tokoku Resmi  ', description: 'Deskripsi situs.', tags: [] })
            .withCsrfToken()
            .loginAs(owner)

        response.assertStatus(200)
        response.assertBodyContains({
            data: { title: 'Tokoku Resmi', is_title_edited: true, is_description_edited: false },
        })

        fakeRemoteSites({
            'https://tokoku.test/robots.txt': { status: 404 },
            'https://tokoku.test/favicon.ico': { status: 404 },
            'https://tokoku.test/*': htmlPage(
                '<title>Judul Baru dari Situs</title><meta name="description" content="Dari situs.">' +
                    '<body>Isi</body>'
            ),
        })
        const job = await app.container.make(CrawlDomainJob)
        await job.handle({ domainId: domain.id })

        await domain.refresh()
        assert.equal(domain.title, 'Tokoku Resmi')
        assert.equal(domain.description, 'Dari situs.')
    })

    test('judul tidak boleh dikosongkan', async ({ client, assert }) => {
        const owner = await createUser()
        const domain = await createDomain({ title: 'Judul dari situs' }, owner)

        const response = await panel(client)
            .put(`/api/v1/domains/${domain.id}/details`)
            .json({ title: '   ', description: 'Deskripsi.', tags: [] })
            .withCsrfToken()
            .loginAs(owner)

        response.assertStatus(422)
        await domain.refresh()
        assert.equal(domain.title, 'Judul dari situs')
        assert.isNull(domain.titleEditedAt)
    })

    test('crawl ulang tetap memperbarui tag otomatis bila pemilik hanya mengubah deskripsi', async ({
        client,
        assert,
    }) => {
        const owner = await createUser()
        const domain = await createDomain(
            { url: 'https://tokoku.test', host: 'tokoku.test' },
            owner
        )
        await panel(client)
            .put(`/api/v1/domains/${domain.id}/details`)
            .json({ title: domain.title, description: 'Deskripsi pilihan pemilik.', tags: [] })
            .withCsrfToken()
            .loginAs(owner)
        fakeRemoteSites({
            'https://tokoku.test/robots.txt': { status: 404 },
            'https://tokoku.test/favicon.ico': { status: 404 },
            'https://tokoku.test/*': htmlPage(
                '<title>Tokoku</title><meta name="keywords" content="otomatis"><body>Isi</body>'
            ),
        })

        const job = await app.container.make(CrawlDomainJob)
        await job.handle({ domainId: domain.id })

        await domain.refresh()
        assert.equal(domain.description, 'Deskripsi pilihan pemilik.')
        assert.deepEqual(await tagNamesOf(domain), ['otomatis'])
    })
})

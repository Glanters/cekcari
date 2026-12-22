import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import { INTEGRATION_TOKEN_SETTING_KEY } from '#services/integrationToken'
import { createSuperadmin, createUser } from '#tests/functional/auth/authHelpers'
import { createDomain } from '#tests/functional/domains/domainHelpers'
import { panel, search } from '#tests/helpers'

const TOKEN_PATH = '/api/v1/integration-token'
const DOMAINS_PATH = '/api/v1/integrations/domains'

test.group('Integrasi: token dari panel dan daftar link', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())

    test('superadmin membuat token sekali tampil, hanya hash yang tersimpan', async ({
        client,
        assert,
    }) => {
        const superadmin = await createSuperadmin()

        const empty = await panel(client).get(TOKEN_PATH).loginAs(superadmin)
        empty.assertStatus(200)
        assert.deepEqual(empty.body().data, { has_token: false, hint: null, created_at: null })

        const created = await panel(client).post(TOKEN_PATH).withCsrfToken().loginAs(superadmin)
        created.assertStatus(201)
        const token: string = created.body().data.token
        assert.isAtLeast(token.length, 40)
        assert.equal(created.body().data.hint, token.slice(-4))

        const row = await db
            .from('app_settings')
            .where('key', INTEGRATION_TOKEN_SETTING_KEY)
            .first()
        assert.notInclude(JSON.stringify(row.value), token)

        const shown = await panel(client).get(TOKEN_PATH).loginAs(superadmin)
        assert.notProperty(shown.body().data, 'token')
        assert.isTrue(shown.body().data.has_token)
        assert.notInclude(shown.text(), token)
    })

    test('member biasa tidak bisa membuat atau melihat token', async ({ client }) => {
        const member = await createUser()

        const view = await panel(client).get(TOKEN_PATH).loginAs(member)
        view.assertStatus(403)
        const create = await panel(client).post(TOKEN_PATH).withCsrfToken().loginAs(member)
        create.assertStatus(403)
    })

    test('token aktif mendapat link aktif per halaman, tanpa link yang dihapus', async ({
        client,
        assert,
    }) => {
        const superadmin = await createSuperadmin()
        const created = await panel(client).post(TOKEN_PATH).withCsrfToken().loginAs(superadmin)
        const token: string = created.body().data.token

        const first = await createDomain({ host: 'satu.test', title: 'Satu' })
        await createDomain({ host: 'dua.test' })
        await createDomain({ host: 'hapus.test', deletedAt: DateTime.now() })

        const page = await panel(client)
            .get(`${DOMAINS_PATH}?per_page=1`)
            .header('Authorization', `Bearer ${token}`)
        page.assertStatus(200)
        const body = page.body()
        assert.isTrue(body.success)
        assert.equal(body.data.pagination.per_page, 1)
        assert.equal(body.data.pagination.page, 1)
        assert.deepEqual(Object.keys(body.data.items[0]).sort(), [
            'created_at',
            'host',
            'id',
            'title',
            'updated_at',
            'url',
        ])

        const all = await panel(client)
            .get(`${DOMAINS_PATH}?per_page=500`)
            .header('Authorization', `Bearer ${token}`)
        const hosts = all.body().data.items.map((item: { host: string }) => item.host)
        assert.includeMembers(hosts, ['satu.test', 'dua.test'])
        assert.notInclude(hosts, 'hapus.test')
        assert.include(
            all.body().data.items.find((item: { id: number }) => item.id === first.id),
            { url: 'https://satu.test', title: 'Satu' }
        )
    })

    test('tanpa token, token salah, token lama, atau token dicabut ditolak', async ({ client }) => {
        const superadmin = await createSuperadmin()
        await createDomain()

        const none = await panel(client).get(DOMAINS_PATH)
        none.assertStatus(401)

        const first = await panel(client).post(TOKEN_PATH).withCsrfToken().loginAs(superadmin)
        const oldToken: string = first.body().data.token

        const wrong = await panel(client)
            .get(DOMAINS_PATH)
            .header('Authorization', `Bearer ${oldToken}x`)
        wrong.assertStatus(401)

        // Membuat token baru langsung mencabut token lama.
        const second = await panel(client).post(TOKEN_PATH).withCsrfToken().loginAs(superadmin)
        const newToken: string = second.body().data.token
        const old = await panel(client)
            .get(DOMAINS_PATH)
            .header('Authorization', `Bearer ${oldToken}`)
        old.assertStatus(401)
        const current = await panel(client)
            .get(DOMAINS_PATH)
            .header('Authorization', `Bearer ${newToken}`)
        current.assertStatus(200)

        const revoked = await panel(client).delete(TOKEN_PATH).withCsrfToken().loginAs(superadmin)
        revoked.assertStatus(200)
        const afterRevoke = await panel(client)
            .get(DOMAINS_PATH)
            .header('Authorization', `Bearer ${newToken}`)
        afterRevoke.assertStatus(401)
    })

    test('daftar link tidak tersedia di domain pencarian publik', async ({ client }) => {
        const response = await search(client).get(DOMAINS_PATH).header('Authorization', 'Bearer x')

        response.assertStatus(404)
    })
})

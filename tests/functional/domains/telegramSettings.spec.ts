import { test } from '@japa/runner'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import TelegramNotifier, { type TelegramTransport } from '#services/TelegramNotifier'
import { TELEGRAM_SETTING_KEY, telegramSettings } from '#services/telegramSettings'
import { createSuperadmin, createUser } from '#tests/functional/auth/authHelpers'
import { panel } from '#tests/helpers'

const PATH = '/api/v1/telegram-settings'
const BOT_TOKEN = `123456:${'A'.repeat(35)}`

function useTransport(transport: TelegramTransport): void {
    app.container.swap(TelegramNotifier, () => new TelegramNotifier(transport))
}

test.group('Pengaturan Telegram', (group) => {
    group.each.setup(() => testUtils.db().withGlobalTransaction())
    group.each.teardown(() => app.container.restore(TelegramNotifier))

    test('token tersimpan terenkripsi dan tidak pernah dikirim kembali', async ({
        client,
        assert,
    }) => {
        const superadmin = await createSuperadmin()

        const empty = await panel(client).get(PATH).loginAs(superadmin)
        assert.deepEqual(empty.body().data, { has_bot_token: false, chat_id: '' })

        const saved = await panel(client)
            .put(PATH)
            .json({ bot_token: BOT_TOKEN, chat_id: '-1001234567890' })
            .withCsrfToken()
            .loginAs(superadmin)
        saved.assertStatus(200)
        assert.deepEqual(saved.body().data, { has_bot_token: true, chat_id: '-1001234567890' })
        assert.notInclude(saved.text(), BOT_TOKEN)

        const row = await db.from('app_settings').where('key', TELEGRAM_SETTING_KEY).first()
        assert.notInclude(JSON.stringify(row.value), BOT_TOKEN)

        // Mengganti tujuan saja tidak menghapus token yang tersimpan.
        await panel(client)
            .put(PATH)
            .json({ bot_token: '', chat_id: '@kanal_uji' })
            .withCsrfToken()
            .loginAs(superadmin)
        assert.deepEqual(await telegramSettings(), { botToken: BOT_TOKEN, chatId: '@kanal_uji' })

        const removed = await panel(client).delete(PATH).withCsrfToken().loginAs(superadmin)
        removed.assertStatus(200)
        assert.isNull(await telegramSettings())
    })

    test('isian yang salah ditolak dengan pesan per kolom', async ({ client, assert }) => {
        const superadmin = await createSuperadmin()

        for (const [body, field] of [
            [{ chat_id: '123' }, 'bot_token'],
            [{ bot_token: 'bukan-token', chat_id: '123' }, 'bot_token'],
            [{ bot_token: BOT_TOKEN, chat_id: 'grup saya' }, 'chat_id'],
            [{ bot_token: BOT_TOKEN }, 'chat_id'],
        ] as const) {
            const response = await panel(client)
                .put(PATH)
                .json(body)
                .withCsrfToken()
                .loginAs(superadmin)
            response.assertStatus(422)
            assert.property(response.body().errors, field)
        }
    })

    test('pesan uji terkirim, dan kegagalannya dijelaskan tanpa membocorkan token', async ({
        client,
        assert,
    }) => {
        const superadmin = await createSuperadmin()
        const sendTest = () =>
            panel(client).post(`${PATH}/test-messages`).withCsrfToken().loginAs(superadmin)

        const unset = await sendTest()
        unset.assertStatus(422)

        await panel(client)
            .put(PATH)
            .json({ bot_token: BOT_TOKEN, chat_id: '123' })
            .withCsrfToken()
            .loginAs(superadmin)

        const sentTo: string[] = []
        useTransport(async ({ chatId }) => {
            sentTo.push(chatId)

            return 200
        })
        const sent = await sendTest()
        sent.assertStatus(200)
        assert.deepEqual(sentTo, ['123'])

        useTransport(async () => 401)
        const rejected = await sendTest()
        rejected.assertStatus(422)
        assert.include(rejected.body().message, 'Token bot tidak dikenali')

        useTransport(async ({ botToken }) => {
            throw new Error(`gagal membuka /bot${botToken}/sendMessage`)
        })
        const offline = await sendTest()
        offline.assertStatus(422)
        assert.notInclude(offline.text(), BOT_TOKEN)
    })

    test('member tidak boleh melihat maupun mengubahnya', async ({ client }) => {
        const member = await createUser()

        const show = await panel(client).get(PATH).loginAs(member)
        show.assertStatus(403)
        const update = await panel(client)
            .put(PATH)
            .json({ bot_token: BOT_TOKEN, chat_id: '123' })
            .withCsrfToken()
            .loginAs(member)
        update.assertStatus(403)
        const sent = await panel(client)
            .post(`${PATH}/test-messages`)
            .withCsrfToken()
            .loginAs(member)
        sent.assertStatus(403)
    })
})

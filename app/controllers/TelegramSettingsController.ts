import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { PERMISSIONS, authorize } from '#services/permissions'
import TelegramNotifier, { TelegramException } from '#services/TelegramNotifier'
import {
    clearTelegramSettings,
    saveTelegramSettings,
    telegramSettings,
} from '#services/telegramSettings'
import { failure, success } from '#support/apiResponse'
import { updateTelegramSettingValidator } from '#validators/telegramValidator'

// Token tidak pernah dikirim kembali ke browser, cukup diketahui sudah terisi atau belum.
async function presentSettings() {
    const settings = await telegramSettings()

    return { has_bot_token: settings !== null, chat_id: settings?.chatId ?? '' }
}

/**
 * Notifikasi Telegram untuk aduan baru, diatur dari menu Aduan.
 */
@inject()
export default class TelegramSettingsController {
    constructor(private readonly notifier: TelegramNotifier) {}

    async show(ctx: HttpContext) {
        await authorize(ctx.auth.getUserOrFail(), PERMISSIONS.manageComplaints)

        return success(ctx, 'Pengaturan Telegram berhasil diambil', await presentSettings())
    }

    async update(ctx: HttpContext) {
        const admin = ctx.auth.getUserOrFail()
        await authorize(admin, PERMISSIONS.manageComplaints)

        const input = await ctx.request.validateUsing(updateTelegramSettingValidator)
        const current = await telegramSettings()
        const botToken = input.bot_token || current?.botToken

        if (!botToken) {
            const message = 'Token bot wajib diisi.'

            return failure(ctx, message, { bot_token: [message] }, 422)
        }

        await saveTelegramSettings({ botToken, chatId: input.chat_id }, admin)

        return success(ctx, 'Pengaturan Telegram disimpan', await presentSettings())
    }

    async destroy(ctx: HttpContext) {
        const admin = ctx.auth.getUserOrFail()
        await authorize(admin, PERMISSIONS.manageComplaints)
        await clearTelegramSettings(admin)

        return success(ctx, 'Notifikasi Telegram dimatikan', await presentSettings())
    }

    async sendTest(ctx: HttpContext) {
        await authorize(ctx.auth.getUserOrFail(), PERMISSIONS.manageComplaints)

        try {
            await this.notifier.send(
                '✅ Notifikasi carikan.id tersambung. Aduan baru akan dikabarkan di sini.'
            )
        } catch (error) {
            if (error instanceof TelegramException) {
                return failure(ctx, error.message, {}, 422)
            }

            throw error
        }

        return success(ctx, 'Pesan uji terkirim')
    }
}

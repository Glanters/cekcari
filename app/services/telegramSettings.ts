import encryption from '@adonisjs/core/services/encryption'
import AppSetting from '#models/AppSetting'
import type User from '#models/user'

export const TELEGRAM_SETTING_KEY = 'notifications.telegram'

export type TelegramSettings = { botToken: string; chatId: string }

// Token bot memberi kendali penuh atas bot, jadi hanya bentuk terenkripsinya yang masuk basis data.
type StoredSettings = { encrypted_bot_token: string; chat_id: string }

/**
 * Null bila belum diisi. Token yang tidak bisa didekripsi (APP_KEY berganti) juga dianggap belum
 * diisi, supaya superadmin cukup mengisinya ulang dari dasbor.
 */
export async function telegramSettings(): Promise<TelegramSettings | null> {
    const stored = (await AppSetting.valueOf(TELEGRAM_SETTING_KEY, null)) as StoredSettings | null
    const botToken = stored ? encryption.decrypt<string>(stored.encrypted_bot_token) : null

    return stored && botToken ? { botToken, chatId: stored.chat_id } : null
}

export async function saveTelegramSettings(
    { botToken, chatId }: TelegramSettings,
    changedBy: User
): Promise<void> {
    const stored: StoredSettings = {
        encrypted_bot_token: encryption.encrypt(botToken),
        chat_id: chatId,
    }

    await AppSetting.store(TELEGRAM_SETTING_KEY, stored, changedBy.id)
}

export async function clearTelegramSettings(changedBy: User): Promise<void> {
    await AppSetting.store(TELEGRAM_SETTING_KEY, null, changedBy.id)
}

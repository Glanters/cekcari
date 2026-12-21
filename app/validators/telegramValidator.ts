import vine from '@vinejs/vine'
import { localizedMessages } from '#validators/localizedMessages'

export const updateTelegramSettingValidator = vine.create({
    // Kosong berarti token yang sudah tersimpan tetap dipakai; token itu tidak pernah dikirim ke browser.
    bot_token: vine
        .string()
        .trim()
        .regex(/^\d+:[\w-]{30,100}$/)
        .nullable()
        .optional(),
    chat_id: vine
        .string()
        .trim()
        .regex(/^(-?\d{1,20}|@\w{5,32})$/),
})

updateTelegramSettingValidator.messagesProvider = localizedMessages(
    { bot_token: 'token bot', chat_id: 'ID chat' },
    {
        'bot_token.regex':
            'Token bot tidak sesuai. Bentuknya angka, titik dua, lalu huruf acak, seperti yang diberikan @BotFather.',
        'chat_id.regex':
            'ID chat harus berupa angka (grup biasanya diawali tanda minus) atau @namakanal.',
    }
)

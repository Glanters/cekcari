import axios from 'axios'
import { telegramSettings } from '#services/telegramSettings'

const TIMEOUT_MS = 10_000

export type TelegramMessage = { botToken: string; chatId: string; text: string; timeoutMs: number }

// Dipisah supaya test bisa mengganti jaringan; mengembalikan status HTTP jawaban Telegram.
export type TelegramTransport = (message: TelegramMessage) => Promise<number>

export const axiosTelegramTransport: TelegramTransport = async ({
    botToken,
    chatId,
    text,
    timeoutMs,
}) => {
    const response = await axios.post(
        `https://api.telegram.org/bot${botToken}/sendMessage`,
        // Tanpa parse_mode: nama situs dikirim apa adanya, jadi tidak ada karakter yang perlu diloloskan.
        { chat_id: chatId, text, link_preview_options: { is_disabled: true } },
        { timeout: timeoutMs, validateStatus: () => true, maxRedirects: 0 }
    )

    return response.status
}

/**
 * Pesannya aman ditampilkan ke superadmin dan tidak pernah memuat token bot.
 */
export class TelegramException extends Error {}

function rejectionMessage(status: number): string {
    switch (status) {
        case 400:
            return 'Telegram tidak menemukan ID chat ini. Periksa ID-nya, dan pastikan bot sudah ditambahkan ke grup.'
        case 401:
        case 404:
            return 'Token bot tidak dikenali Telegram. Salin ulang token dari @BotFather.'
        case 403:
            return 'Bot tidak boleh mengirim ke chat ini. Tambahkan bot ke grup, atau kirim /start ke bot lebih dulu.'
        default:
            return `Telegram menolak pesan (kode ${status}). Coba lagi beberapa saat lagi.`
    }
}

export default class TelegramNotifier {
    constructor(private readonly transport: TelegramTransport = axiosTelegramTransport) {}

    async isConfigured(): Promise<boolean> {
        return (await telegramSettings()) !== null
    }

    async send(text: string): Promise<void> {
        const settings = await telegramSettings()

        if (settings === null) {
            throw new TelegramException('Token bot dan ID chat Telegram belum diisi.')
        }

        let status: number

        try {
            status = await this.transport({ ...settings, text, timeoutMs: TIMEOUT_MS })
        } catch {
            // Galat Axios tidak diteruskan: alamat permintaannya berisi token bot dan bisa masuk ke log.
            throw new TelegramException(
                'Telegram tidak dapat dihubungi. Coba lagi beberapa saat lagi.'
            )
        }

        if (status < 200 || status >= 300) {
            throw new TelegramException(rejectionMessage(status))
        }
    }
}

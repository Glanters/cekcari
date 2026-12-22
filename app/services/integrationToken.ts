import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import AppSetting from '#models/AppSetting'
import type User from '#models/user'

export const INTEGRATION_TOKEN_SETTING_KEY = 'integrations.api_token'

// Token acak 256-bit, jadi hash SHA-256 tanpa salt sudah cukup: tidak bisa ditebak dari hash-nya.
type StoredToken = { token_hash: string; hint: string; created_at: string }

export type IntegrationTokenInfo = {
    has_token: boolean
    hint: string | null
    created_at: string | null
}

function hashOf(token: string): Buffer {
    return createHash('sha256').update(token).digest()
}

async function storedToken(): Promise<StoredToken | null> {
    return (await AppSetting.valueOf(INTEGRATION_TOKEN_SETTING_KEY, null)) as StoredToken | null
}

/**
 * Token untuk aplikasi lain (mis. Aduan) membaca /api/v1/integrations/*. Dibuat dari panel;
 * yang tersimpan hanya hash-nya, jadi token lengkap hanya terlihat sekali saat dibuat.
 */
export async function integrationTokenInfo(): Promise<IntegrationTokenInfo> {
    const stored = await storedToken()

    return {
        has_token: stored !== null,
        hint: stored?.hint ?? null,
        created_at: stored?.created_at ?? null,
    }
}

// Membuat token baru sekaligus mencabut token lama.
export async function issueIntegrationToken(changedBy: User): Promise<string> {
    const token = randomBytes(32).toString('base64url')
    const stored: StoredToken = {
        token_hash: hashOf(token).toString('hex'),
        hint: token.slice(-4),
        created_at: new Date().toISOString(),
    }

    await AppSetting.store(INTEGRATION_TOKEN_SETTING_KEY, stored, changedBy.id)

    return token
}

export async function revokeIntegrationToken(changedBy: User): Promise<void> {
    await AppSetting.store(INTEGRATION_TOKEN_SETTING_KEY, null, changedBy.id)
}

export async function isValidIntegrationToken(token: string): Promise<boolean> {
    const stored = await storedToken()
    if (!stored || !token) {
        return false
    }

    return timingSafeEqual(hashOf(token), Buffer.from(stored.token_hash, 'hex'))
}

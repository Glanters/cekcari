import type BlockedKeyword from '#models/BlockedKeyword'

export function presentBlockedKeyword(keyword: BlockedKeyword) {
    return {
        id: Number(keyword.id),
        phrase: keyword.phrase,
        created_at: keyword.createdAt?.toISO() ?? null,
    }
}

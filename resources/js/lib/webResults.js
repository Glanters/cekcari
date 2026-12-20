/**
 * Hasil web OpenSERP hanya untuk kata kunci yang situsnya tidak ada di carikan.id. Begitu ada situs yang
 * cocok (termasuk setelah koreksi salah ketik), hanya situs carikan.id yang tampil, tanpa digabung hasil web.
 * Nama mirip dan sebagian kata hanya tebakan, bukan situs yang dicari, jadi hasil web tetap disertakan.
 * Kata blokir dari panel tidak pernah ke web.
 */
export function needsWebResults(payload, page) {
    if (!payload.allows_web_results || page !== 1) {
        return false;
    }

    return !hasOwnResults(payload) || payload.is_fuzzy || payload.is_partial;
}

export function hasOwnResults(payload) {
    return payload.items.length > 0 || payload.promoted !== null;
}

import { describe, expect, it } from 'vitest';
import { hasOwnResults, needsWebResults } from './webResults';

function payloadOf(overrides = {}) {
    return { items: [], promoted: null, is_fuzzy: false, is_partial: false, allows_web_results: true, ...overrides };
}

describe('needsWebResults', () => {
    it('tidak menggabungkan hasil web bila situsnya ada di carikan.id, walaupun hanya satu', () => {
        expect(needsWebResults(payloadOf({ items: [{ id: 1 }] }), 1)).toBe(false);
    });

    it('tidak menggabungkan hasil web bila yang cocok hanya situs promosi', () => {
        expect(needsWebResults(payloadOf({ promoted: { id: 1 } }), 1)).toBe(false);
    });

    it('mengambil hasil web bila carikan.id tidak punya situsnya', () => {
        expect(needsWebResults(payloadOf(), 1)).toBe(true);
        // Server menandai pencarian tanpa hasil apa pun sebagai nama mirip.
        expect(needsWebResults(payloadOf({ is_fuzzy: true }), 1)).toBe(true);
    });

    it('tetap mengambil hasil web bila situs carikan.id hanya tebakan', () => {
        expect(needsWebResults(payloadOf({ items: [{ id: 1 }], is_fuzzy: true }), 1)).toBe(true);
        expect(needsWebResults(payloadOf({ items: [{ id: 1 }], is_partial: true }), 1)).toBe(true);
    });

    it('tidak mengambil hasil web untuk kata blokir dan halaman kedua dan seterusnya', () => {
        expect(needsWebResults(payloadOf({ allows_web_results: false }), 1)).toBe(false);
        expect(needsWebResults(payloadOf(), 2)).toBe(false);
    });
});

describe('hasOwnResults', () => {
    it('menghitung situs promosi sebagai situs carikan.id', () => {
        expect(hasOwnResults(payloadOf())).toBe(false);
        expect(hasOwnResults(payloadOf({ promoted: { id: 1 } }))).toBe(true);
    });
});

import { describe, expect, it } from 'vitest';
import { SUMMARY_FILTERS, automaticCheckNoticeOf, complaintDisplayOf, nawalaDisplayOf } from '@/lib/complaints';

describe('complaintDisplayOf', () => {
    it('membedakan ada aduan, tidak ada aduan, dan belum dicek', () => {
        expect(complaintDisplayOf('reported')).toEqual({ label: 'Ada aduan', tone: 'danger' });
        expect(complaintDisplayOf('clear')).toEqual({ label: 'Tidak ada aduan', tone: 'success' });
        expect(complaintDisplayOf(null)).toEqual({ label: 'Belum dicek', tone: 'neutral' });
    });
});

describe('nawalaDisplayOf', () => {
    it('tidak menampilkan link yang belum dicek sebagai aman', () => {
        expect(nawalaDisplayOf('blocked').label).toBe('Terblokir');
        expect(nawalaDisplayOf('safe').label).toBe('Aman');
        expect(nawalaDisplayOf(null)).toEqual({ label: 'Belum dicek', tone: 'neutral' });
    });
});

describe('SUMMARY_FILTERS', () => {
    it('memuat semua link lebih dulu, lalu satu kartu per saringan API', () => {
        expect(SUMMARY_FILTERS.map((filter) => filter.status)).toEqual([
            null,
            'reported',
            'clear',
            'unchecked',
            'nawala_blocked',
        ]);
    });
});

describe('automaticCheckNoticeOf', () => {
    const noticeOf = (condition, times = {}) =>
        automaticCheckNoticeOf({ condition, retry_at: null, last_checked_at: null, ...times }, (iso) => `<${iso}>`);

    it('menyebut kapan hasil terakhir masuk saat berjalan', () => {
        expect(noticeOf('running', { last_checked_at: 'tadi' })).toEqual({
            isProblem: false,
            text: 'Cek aduan otomatis berjalan, terakhir <tadi>.',
        });
    });

    it('menandai penolakan sebagai masalah dan menyebut kapan dicoba lagi', () => {
        const notice = noticeOf('refused', { retry_at: 'nanti' });

        expect(notice.isProblem).toBe(true);
        expect(notice.text).toContain('ditolak pemeriksaan bot aduankonten.id. Dicoba lagi <nanti>.');
    });

    it('membedakan menunggu batas permintaan dari gangguan', () => {
        expect(noticeOf('rate_limited').isProblem).toBe(false);
        expect(noticeOf('unreachable').isProblem).toBe(true);
        expect(noticeOf('unrecognized').isProblem).toBe(true);
    });

    it('tidak mengaku berjalan sebelum pengecekan pertama', () => {
        expect(noticeOf(null).text).toBe('Cek aduan otomatis belum berjalan.');
    });
});

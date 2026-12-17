import { describe, expect, it } from 'vitest';
import {
    buildKeywordSheetRows,
    buildRecapSheetRows,
    formatPercent,
    percentChange,
    previousPeriod,
    reportHighlights,
    customPeriodError,
    dayCount,
    formatPeriod,
    periodFromQuery,
    periodToParams,
    recapFileName,
    todayInJakarta,
} from './statisticsReport';

describe('periodFromQuery', () => {
    it('memakai tanggal pilihan bila keduanya tanggal yang benar', () => {
        expect(periodFromQuery({ from: '2026-12-01', to: '2026-12-17' })).toEqual({
            range: 'custom',
            from: '2026-12-01',
            to: '2026-12-17',
        });
    });

    it('kembali ke 7 hari untuk nilai yang rusak', () => {
        expect(periodFromQuery({ from: '2026-02-30', to: '2026-03-01' })).toEqual({ range: '7d' });
        expect(periodFromQuery({ range: 'setahun' })).toEqual({ range: '7d' });
        expect(periodFromQuery({ range: 'yesterday' })).toEqual({ range: 'yesterday' });
    });
});

describe('periodToParams', () => {
    it('mengirim from/to untuk tanggal pilihan dan range untuk rentang siap pakai', () => {
        expect(periodToParams({ range: 'custom', from: '2026-12-01', to: '2026-12-02' })).toEqual({
            from: '2026-12-01',
            to: '2026-12-02',
        });
        expect(periodToParams({ range: '30d' })).toEqual({ range: '30d' });
    });
});

describe('customPeriodError', () => {
    const today = '2026-12-17';

    it('menerima periode yang wajar', () => {
        expect(customPeriodError('2026-12-01', '2026-12-17', today)).toBe('');
        expect(customPeriodError('2026-12-17', '2026-12-17', today)).toBe('');
    });

    it('menolak tanggal kosong, terbalik, di masa depan, atau lebih dari 366 hari', () => {
        expect(customPeriodError('', '2026-12-17', today)).toMatch('Isi tanggal');
        expect(customPeriodError('2026-12-10', '2026-12-01', today)).toMatch('sebelum tanggal awal');
        expect(customPeriodError('2026-12-01', '2026-12-18', today)).toMatch('melewati hari ini');
        expect(customPeriodError('2025-12-15', '2026-12-17', today)).toMatch('366 hari');
    });
});

describe('formatPeriod', () => {
    it('menulis periode dengan nama bulan Indonesia', () => {
        expect(formatPeriod('2026-12-17', '2026-12-17')).toBe('17 Desember 2026');
        expect(formatPeriod('2026-12-01', '2026-12-17')).toBe('1–17 Desember 2026');
        expect(formatPeriod('2026-11-28', '2026-12-03')).toBe('28 Nov – 3 Des 2026');
        expect(formatPeriod('2025-12-28', '2026-01-03')).toBe('28 Des 2025 – 3 Jan 2026');
    });

    it('menghitung jumlah hari termasuk kedua ujungnya', () => {
        expect(dayCount('2026-12-01', '2026-12-17')).toBe(17);
        expect(dayCount('2026-12-17', '2026-12-17')).toBe(1);
    });
});

describe('todayInJakarta', () => {
    it('memakai tanggal Indonesia walau di UTC masih kemarin', () => {
        expect(todayInJakarta(new Date('2026-12-16T18:30:00Z'))).toBe('2026-12-17');
    });
});

describe('buildRecapSheetRows', () => {
    const period = { from: '2026-12-16', to: '2026-12-17' };
    const items = [
        { date: '2026-12-16', visitors: 4, visits: 9, clicks: 3, unique_clicks: 2, searches: 8, apk_downloads: 1, app_installs: 1, app_users: 2 },
        { date: '2026-12-17', visitors: 5, visits: 7, clicks: 1, unique_clicks: 1, searches: 6, apk_downloads: 0, app_installs: 0, app_users: 2 },
    ];
    const summary = { visitors: { unique: 6, visits: 16 }, clicks: { total: 4, unique: 3 } };
    const insights = { searches: { total: 14 }, app: { apk_downloads: 1, app_installs: 1, app_users: 3 } };
    const downloadedAt = new Date(2026, 11, 17, 9, 5);

    it('superadmin mendapat kolom pengunjung dan total pengunjung unik dari ringkasan', () => {
        const rows = buildRecapSheetRows({ period, items, summary, insights, canViewAll: true, downloadedAt });

        expect(rows[1][0]).toBe('Periode: 16–17 Desember 2026 (2 hari)');
        expect(rows[2][0]).toBe('Diunduh: 17 Desember 2026 09.05');
        expect(rows[4]).toEqual([
            'Tanggal',
            'Hari',
            'Pengunjung',
            'Kunjungan',
            'Klik ke situs',
            'Pengunjung yang mengklik',
            'Pencarian',
            'Unduhan APK',
            'Dipasang ke layar utama',
            'Pengguna aplikasi',
        ]);
        expect(rows[5]).toEqual([new Date(2026, 11, 16), 'Rabu', 4, 9, 3, 2, 8, 1, 1, 2]);
        expect(rows[6]).toEqual([new Date(2026, 11, 17), 'Kamis', 5, 7, 1, 1, 6, 0, 0, 2]);
        // Pengguna aplikasi yang sama di dua hari dihitung sekali (3, bukan 4).
        expect(rows[7]).toEqual(['Total periode', '', 6, 16, 4, 3, 14, 1, 1, 3]);
    });

    it('member hanya mendapat kolom klik', () => {
        const rows = buildRecapSheetRows({
            period,
            items: items.map((item) => ({ ...item, visitors: null, visits: null })),
            summary: { visitors: null, clicks: summary.clicks },
            canViewAll: false,
            downloadedAt,
        });

        expect(rows[4]).toEqual(['Tanggal', 'Hari', 'Klik ke situs', 'Pengunjung yang mengklik']);
        expect(rows[5]).toEqual([new Date(2026, 11, 16), 'Rabu', 3, 2]);
        expect(rows[7]).toEqual(['Total periode', '', 4, 3]);
    });
});

describe('recapFileName', () => {
    it('memuat tanggal periode', () => {
        expect(recapFileName({ from: '2026-12-17', to: '2026-12-17' })).toBe('rekap-statistik-carikan-2026-12-17.xlsx');
        expect(recapFileName({ from: '2026-12-01', to: '2026-12-17' })).toBe('rekap-statistik-carikan-2026-12-01_sd_2026-12-17.xlsx');
    });
});

describe('laporan PDF', () => {
    it('membandingkan dengan periode sebelumnya yang sama panjang', () => {
        expect(previousPeriod({ from: '2026-12-11', to: '2026-12-17' })).toEqual({ from: '2026-12-04', to: '2026-12-10' });
        expect(previousPeriod({ from: '2026-12-01', to: '2026-12-01' })).toEqual({ from: '2026-11-30', to: '2026-11-30' });
    });

    it('menghitung perubahan persen, kosong bila periode sebelumnya nol', () => {
        expect(percentChange(120, 100)).toBe(20);
        expect(percentChange(50, 200)).toBe(-75);
        expect(percentChange(10, 0)).toBeNull();
        expect(formatPercent(12.5, 1)).toBe('12,5%');
    });

    it('menyusun sorotan: rata-rata, hari tersibuk, dan rasio klik', () => {
        const items = [
            { date: '2026-12-16', visitors: 4, visits: 9, clicks: 3, unique_clicks: 2 },
            { date: '2026-12-17', visitors: 6, visits: 7, clicks: 1, unique_clicks: 1 },
        ];
        const summary = { visitors: { unique: 8, visits: 16 }, clicks: { total: 4, unique: 2 } };

        expect(reportHighlights(items, summary, true)).toEqual({
            averageClicks: 2,
            busiestClickDay: { date: '2026-12-16', value: 3 },
            averageVisitors: 5,
            busiestVisitorDay: { date: '2026-12-17', value: 6 },
            clickThroughRate: 25,
        });
        expect(reportHighlights(items, { visitors: null, clicks: summary.clicks }, false)).toMatchObject({
            averageVisitors: null,
            busiestVisitorDay: null,
            clickThroughRate: null,
        });
    });

    it('tidak menyebut hari tersibuk bila tidak ada klik sama sekali', () => {
        const items = [{ date: '2026-12-17', visitors: 0, visits: 0, clicks: 0, unique_clicks: 0 }];
        const summary = { visitors: { unique: 0, visits: 0 }, clicks: { total: 0, unique: 0 } };

        expect(reportHighlights(items, summary, true).busiestClickDay).toBeNull();
        expect(reportHighlights(items, summary, true).clickThroughRate).toBeNull();
    });
});

describe('buildKeywordSheetRows', () => {
    it('memberi peringkat kata kunci teratas dan kata kunci tanpa situs', () => {
        const rows = buildKeywordSheetRows({
            period: { from: '2026-12-17', to: '2026-12-17' },
            insights: {
                keywords: [
                    { keyword: 'situs toto', searches: 9, unmatched_searches: 0 },
                    { keyword: 'ayam eropa', searches: 4, unmatched_searches: 4 },
                ],
                unmatched_keywords: [{ keyword: 'ayam eropa', searches: 4, unmatched_searches: 4 }],
            },
        });

        expect(rows[1][0]).toBe('Periode: 17 Desember 2026 (1 hari)');
        expect(rows[5]).toEqual([1, 'situs toto', 9, 0]);
        expect(rows[6]).toEqual([2, 'ayam eropa', 4, 4]);
        expect(rows[10]).toEqual([1, 'ayam eropa', 4, 4]);
    });
});

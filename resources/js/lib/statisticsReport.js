import dayjs from 'dayjs';
import 'dayjs/locale/id';

// Sama dengan batas di server (MAX_PERIOD_DAYS); dicek lebih dulu di sini agar pesan muncul tanpa menunggu server.
export const MAX_PERIOD_DAYS = 366;

export const PRESET_RANGES = [
    { value: 'today', label: 'Hari ini' },
    { value: 'yesterday', label: 'Kemarin' },
    { value: '7d', label: '7 hari' },
    { value: '30d', label: '30 hari' },
    { value: 'all', label: 'Semua' },
];

export const DEFAULT_RANGE = '7d';

// Nama hari dan bulan selalu berbahasa Indonesia, juga di berkas unduhan dan di pengujian.
const day = (value) => dayjs(value).locale('id');

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Tanggal hari ini menurut jam Indonesia (bukan jam perangkat), sama seperti hitungan server.
 */
export function todayInJakarta(now = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(now);
}

function isCalendarDate(value) {
    return typeof value === 'string' && ISO_DATE_PATTERN.test(value) && day(value).format('YYYY-MM-DD') === value;
}

/**
 * Periode dari query string halaman; nilai yang rusak kembali ke rentang bawaan.
 */
export function periodFromQuery(query) {
    if (isCalendarDate(query.from) && isCalendarDate(query.to)) {
        return { range: 'custom', from: query.from, to: query.to };
    }

    const isPreset = PRESET_RANGES.some((preset) => preset.value === query.range);

    return { range: isPreset ? query.range : DEFAULT_RANGE };
}

export function periodToParams(period) {
    return period.range === 'custom' ? { from: period.from, to: period.to } : { range: period.range };
}

/**
 * Pesan kesalahan untuk tanggal pilihan sendiri, atau string kosong bila bisa dipakai.
 */
export function customPeriodError(from, to, today = todayInJakarta()) {
    if (!isCalendarDate(from) || !isCalendarDate(to)) {
        return 'Isi tanggal awal dan tanggal akhir.';
    }

    if (to > today) {
        return 'Tanggal akhir tidak boleh melewati hari ini.';
    }

    if (to < from) {
        return 'Tanggal akhir tidak boleh sebelum tanggal awal.';
    }

    if (dayCount(from, to) > MAX_PERIOD_DAYS) {
        return `Pilih paling lama ${MAX_PERIOD_DAYS} hari.`;
    }

    return '';
}

export function dayCount(from, to) {
    return day(to).diff(day(from), 'day') + 1;
}

/**
 * "17 Desember 2026" untuk satu hari, "1–17 Desember 2026" atau "28 Nov – 3 Des 2026" untuk rentang.
 */
export function formatPeriod(from, to) {
    const start = day(from);
    const end = day(to);

    if (from === to) {
        return end.format('D MMMM YYYY');
    }

    if (start.year() !== end.year()) {
        return `${start.format('D MMM YYYY')} – ${end.format('D MMM YYYY')}`;
    }

    if (start.month() !== end.month()) {
        return `${start.format('D MMM')} – ${end.format('D MMM YYYY')}`;
    }

    return `${start.format('D')}–${end.format('D MMMM YYYY')}`;
}

export function sumOf(items, key) {
    return items.reduce((total, item) => total + Number(item[key] ?? 0), 0);
}

/**
 * Baris lembar Excel "Rekap harian": judul, periode, tabel per tanggal (lama ke baru), lalu total.
 * Total pengunjung, pemasang, dan pengguna aplikasi diambil dari server karena setiap browser hanya
 * dihitung sekali dalam periode, jadi tidak sama dengan menjumlahkan kolomnya.
 */
export function buildRecapSheetRows({ period, items, summary, insights = null, canViewAll, downloadedAt = new Date() }) {
    const header = canViewAll
        ? [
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
          ]
        : ['Tanggal', 'Hari', 'Klik ke situs', 'Pengunjung yang mengklik'];

    const rows = items.map((item) => {
        const date = day(item.date);
        const dateCell = new Date(date.year(), date.month(), date.date());
        const clickCells = [item.clicks, item.unique_clicks];

        return canViewAll
            ? [
                  dateCell,
                  date.format('dddd'),
                  item.visitors,
                  item.visits,
                  ...clickCells,
                  item.searches,
                  item.apk_downloads,
                  item.app_installs,
                  item.app_users,
              ]
            : [dateCell, date.format('dddd'), ...clickCells];
    });

    const clickTotals = [summary.clicks.total, summary.clicks.unique];
    const totalRow = canViewAll
        ? [
              'Total periode',
              '',
              summary.visitors.unique,
              summary.visitors.visits,
              ...clickTotals,
              insights?.searches.total ?? sumOf(items, 'searches'),
              insights?.app.apk_downloads ?? sumOf(items, 'apk_downloads'),
              insights?.app.app_installs ?? sumOf(items, 'app_installs'),
              insights?.app.app_users ?? sumOf(items, 'app_users'),
          ]
        : ['Total periode', '', ...clickTotals];

    const notes = [['Pengunjung dihitung per browser tanpa data pribadi; yang datang di beberapa hari dihitung sekali di total periode.']];

    if (canViewAll) {
        notes.push(
            ['Pencarian hanya dihitung untuk halaman pertama hasil, jadi pindah halaman hasil tidak menambah jumlahnya.'],
            ['Dipasang ke layar utama hanya tercatat di Android; pengguna aplikasi adalah browser yang membuka carikan.id dari ikon di layar utama atau aplikasi Android.'],
        );
    }

    return [
        ['Rekap statistik carikan.id'],
        [`Periode: ${formatPeriod(period.from, period.to)} (${dayCount(period.from, period.to)} hari)`],
        [`Diunduh: ${day(downloadedAt).format('D MMMM YYYY HH.mm')}`],
        [],
        header,
        ...rows,
        totalRow,
        [],
        ...notes,
    ];
}

/**
 * Lembar Excel "Kata kunci": kata kunci paling sering dicari, lalu kata kunci yang belum ada situsnya.
 */
export function buildKeywordSheetRows({ period, insights }) {
    const ranked = (items) => items.map((item, index) => [index + 1, item.keyword, item.searches, item.unmatched_searches]);
    const header = ['Peringkat', 'Kata kunci', 'Dicari', 'Tanpa situs carikan.id'];

    return [
        ['Kata kunci pencarian carikan.id'],
        [`Periode: ${formatPeriod(period.from, period.to)} (${dayCount(period.from, period.to)} hari)`],
        [],
        ['Paling sering dicari'],
        header,
        ...ranked(insights.keywords),
        [],
        ['Dicari tetapi belum ada situsnya di carikan.id'],
        header,
        ...ranked(insights.unmatched_keywords),
    ];
}

export function recapFileName(period) {
    const suffix = period.from === period.to ? period.from : `${period.from}_sd_${period.to}`;

    return `rekap-statistik-carikan-${suffix}.xlsx`;
}

/**
 * Periode sebelumnya dengan panjang yang sama, untuk perbandingan di laporan PDF:
 * 11–17 Desember dibandingkan dengan 4–10 Desember.
 */
export function previousPeriod(period) {
    const length = dayCount(period.from, period.to);

    return {
        from: day(period.from).subtract(length, 'day').format('YYYY-MM-DD'),
        to: day(period.from).subtract(1, 'day').format('YYYY-MM-DD'),
    };
}

/**
 * Perubahan dalam persen (dibulatkan), atau null bila periode sebelumnya kosong sehingga persen tidak berarti.
 */
export function percentChange(current, previous) {
    if (!previous) {
        return null;
    }

    return Math.round(((current - previous) / previous) * 100);
}

export function formatPercent(value, fractionDigits = 0) {
    return `${value.toLocaleString('id-ID', { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits })}%`;
}

function busiestDay(items, key) {
    const best = items.reduce((top, item) => (item[key] > (top?.[key] ?? 0) ? item : top), null);

    return best ? { date: best.date, value: best[key] } : null;
}

/**
 * Angka turunan untuk bagian "Sorotan" di laporan: rata-rata per hari, hari tersibuk, dan seberapa banyak
 * pengunjung yang akhirnya mengklik situs. Angka pengunjung hanya untuk superadmin.
 */
export function reportHighlights(items, summary, canViewAll) {
    const days = Math.max(items.length, 1);

    return {
        averageClicks: summary.clicks.total / days,
        busiestClickDay: busiestDay(items, 'clicks'),
        averageVisitors: canViewAll ? sumOf(items, 'visitors') / days : null,
        busiestVisitorDay: canViewAll ? busiestDay(items, 'visitors') : null,
        clickThroughRate:
            canViewAll && summary.visitors.unique > 0 ? (summary.clicks.unique / summary.visitors.unique) * 100 : null,
    };
}

export function reportDocumentTitle(period) {
    const suffix = period.from === period.to ? period.from : `${period.from}_sd_${period.to}`;

    // Chrome memakai judul halaman sebagai nama berkas saat "Simpan sebagai PDF".
    return `laporan-statistik-carikan-${suffix}`;
}

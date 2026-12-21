// Halaman "Lapor Konten Negatif" Komdigi, dibuka superadmin saat mengecek sendiri. Hasil otomatis
// diisi worker di server.
export const COMPLAINT_SITE_URL = 'https://www.aduankonten.id/';

const UNCHECKED_DISPLAY = { label: 'Belum dicek', tone: 'neutral' };

const COMPLAINT_DISPLAY = {
    reported: { label: 'Ada aduan', tone: 'danger' },
    clear: { label: 'Tidak ada aduan', tone: 'success' },
};

const NAWALA_DISPLAY = {
    blocked: { label: 'Terblokir', tone: 'danger' },
    safe: { label: 'Aman', tone: 'success' },
};

export function complaintDisplayOf(status) {
    return COMPLAINT_DISPLAY[status] ?? UNCHECKED_DISPLAY;
}

export function nawalaDisplayOf(status) {
    return NAWALA_DISPLAY[status] ?? UNCHECKED_DISPLAY;
}

// Kartu rekapan sekaligus saringan tabel: "status" dikirim ke API, "countKey" nama angkanya di rekapan.
// Angka yang menandakan masalah diberi warna bahaya bila tidak nol.
export const SUMMARY_FILTERS = [
    { status: null, countKey: 'total', label: 'Semua link', isAlert: false },
    { status: 'reported', countKey: 'reported', label: 'Ada aduan', isAlert: true },
    { status: 'clear', countKey: 'clear', label: 'Tidak ada aduan', isAlert: false },
    { status: 'unchecked', countKey: 'unchecked', label: 'Aduan belum dicek', isAlert: false },
    { status: 'nawala_blocked', countKey: 'nawala_blocked', label: 'Terblokir Nawala', isAlert: true },
];

/**
 * Keadaan pengecekan otomatis dalam satu kalimat. "relativeTime" mengubah waktu ISO menjadi mis. "3 menit yang lalu".
 */
export function automaticCheckNoticeOf(automaticCheck, relativeTime) {
    const { condition, retry_at: retryAt, last_checked_at: lastCheckedAt } = automaticCheck;
    const retryText = retryAt ? ` Dicoba lagi ${relativeTime(retryAt)}.` : '';

    switch (condition) {
        case 'running':
            return {
                isProblem: false,
                text: lastCheckedAt ? `Cek aduan otomatis berjalan, terakhir ${relativeTime(lastCheckedAt)}.` : 'Cek aduan otomatis berjalan.',
            };
        case 'refused':
            return {
                isProblem: true,
                text: `Cek otomatis ditolak pemeriksaan bot aduankonten.id.${retryText} Sementara itu, cek sendiri lewat tombol Cek.`,
            };
        case 'rate_limited':
            return { isProblem: false, text: `Cek otomatis menunggu batas permintaan aduankonten.id.${retryText}` };
        case 'unreachable':
            return { isProblem: true, text: `aduankonten.id tidak dapat dihubungi dari server.${retryText}` };
        case 'unrecognized':
            return {
                isProblem: true,
                text: 'Jawaban aduankonten.id tidak dikenali; mungkin halamannya berubah. Sementara itu, cek sendiri lewat tombol Cek.',
            };
        default:
            return { isProblem: false, text: 'Cek aduan otomatis belum berjalan.' };
    }
}

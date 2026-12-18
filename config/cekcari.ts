import env from '#start/env'

/**
 * Pengaturan khusus carikan.id. Nilai rahasia tetap hanya dibaca dari .env.
 */
const searchDomain = env.get('SEARCH_DOMAIN').trim().toLowerCase()
// Domain pencarian tambahan (dipisah koma): menampilkan pencarian yang sama dengan domain utama.
const extraSearchDomains = (env.get('SEARCH_EXTRA_DOMAINS') ?? '')
    .split(',')
    .map((domain) => domain.trim().toLowerCase())
    .filter((domain) => domain !== '' && domain !== searchDomain)

export const domains = {
    // Domain pencarian utama; alamatnya dipakai bila domain asal permintaan tidak dikenal.
    search: searchDomain,
    extraSearch: [...new Set(extraSearchDomains)],
    allSearch: [searchDomain, ...new Set(extraSearchDomains)],
    panel: env.get('PANEL_DOMAIN'),
}

export const seo = {
    siteName: 'carikan.id',
    searchUrl: env.get('SEARCH_URL').replace(/\/+$/, ''),
    canonicalUrl: env.get('SEO_CANONICAL_URL')?.replace(/\/+$/, '') || null,
    defaultTitle: 'carikan.id — Mesin Pencari Situs dan Halaman Web Indonesia',
    defaultDescription:
        'Cari situs dan halaman web Indonesia dengan cepat di carikan.id. Ketik kata kunci, temukan situs yang relevan beserta halaman-halaman di dalamnya.',
    imagePath: '/images/brand/cekcari-logo-512.png',
    // Nama lain yang mungkin diketik orang; membantu Google mengenali merek baru dan lamanya.
    alternateNames: ['carikan', 'CekCari'],
    imageSize: 512,
    googleSiteVerification: env.get('GOOGLE_SITE_VERIFICATION') ?? '',
    bingSiteVerification: env.get('BING_SITE_VERIFICATION') ?? '',
    isIndexingAllowed: env.get('SEO_ALLOW_INDEXING') ?? true,
}

/**
 * Aplikasi Android (Trusted Web Activity) yang membungkus carikan.id. Sidik jari sertifikat tanda tangan
 * bukan rahasia: Android mencocokkannya dengan /.well-known/assetlinks.json agar aplikasi tampil layar
 * penuh tanpa bilah alamat. Kunci tanda tangannya sendiri disimpan di luar repository.
 */
export const androidApp = {
    packageName: 'id.carikan.app',
    signingCertFingerprints: [
        '54:86:91:5A:AA:2B:23:E1:D5:40:C2:F2:9E:9C:A4:6F:27:29:DE:EF:32:8F:E2:6D:29:68:90:D1:16:39:9D:BC',
    ],
    // Relatif terhadap folder public/; dibuat ulang dengan Bubblewrap setiap rilis (lihat DEPLOY.md).
    apkFile: 'downloads/carikan.apk',
    downloadName: 'carikan.apk',
}

// Hari statistik (hari ini, 7 hari, 30 hari) mengikuti jam Indonesia, bukan jam server (UTC).
export const statistics = {
    timezone: 'Asia/Jakarta',
}

export const crawler = {
    maxPages: env.get('CRAWLER_MAX_PAGES') ?? 50,
    userAgent: env.get('CRAWLER_USER_AGENT') ?? 'CekCariBot/1.0',
    timeoutSeconds: 10,
    maxRedirects: 3,
    maxBytes: 2 * 1024 * 1024,
    maxContentChars: 20000,
    delayMs: env.get('CRAWLER_DELAY_MS') ?? 500,
    maxLogoBytes: 512 * 1024,
}

export const nawala = {
    apiUrl: env.get('NAWALA_API_URL') ?? '',
    apiKey: env.get('NAWALA_API_KEY'),
    timeoutMs: env.get('NAWALA_TIMEOUT_MS') ?? 30000,
}

// Hasil web dari server OpenSERP sendiri saat carikan.id tidak punya situs untuk kata kunci itu.
// Bila alamatnya kosong, fitur ini mati dan halaman hanya menampilkan saran pencarian.
export const webSearch = {
    openSerpUrl: (env.get('OPENSERP_URL') ?? '').trim(),
    engines: env.get('OPENSERP_ENGINES') ?? 'duckduckgo,bing,google',
    timeoutMs: env.get('OPENSERP_TIMEOUT_MS') ?? 30000,
    // OpenSERP lambat dan bisa terkena CAPTCHA, jadi kata kunci yang sama memakai hasil tersimpan.
    cacheSeconds: env.get('OPENSERP_CACHE_SECONDS') ?? 21600,
}

export const accountCenter = {
    driver: env.get('ACCOUNTCENTER_DRIVER') ?? 'http',
    uri: env.get('ACCOUNTCENTER_URI') ?? '',
    name: env.get('ACCOUNTCENTER_NAME') ?? '',
    secret: env.get('ACCOUNTCENTER_SECRET'),
    timeoutMs: env.get('ACCOUNTCENTER_TIMEOUT_MS') ?? 8000,
    dummyPassword: env.get('ACCOUNTCENTER_DUMMY_PASSWORD'),
    isDummyAllowedInProduction: env.get('ACCOUNTCENTER_DUMMY_IN_PRODUCTION') ?? false,
    superadminEmails: env.get('ACCOUNTCENTER_SUPERADMIN_EMAILS') ?? '',
}

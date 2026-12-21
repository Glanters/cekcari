import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import { compactText } from '#support/compactText'
import { NAMED_SITE_LATERAL_SQL } from '#support/namedSite'
import { slugOf } from '#support/slug'

// Satu halaman direktori memuat 100 situs: cukup ringan dibuka di ponsel, tetap sedikit halaman untuk dirayapi.
export const DIRECTORY_PAGE_SIZE = 100
// Topik dengan satu situs saja terlalu tipis untuk diindeks; halamannya tetap ada tetapi noindex.
export const MIN_INDEXED_TOPIC_ENTRIES = 2
const MAX_PAGES_PER_ENTRY = 30
// Kandidat halaman diambil lebih banyak dari yang ditampilkan karena judul kembar dibuang.
const PAGE_CANDIDATES = 120
const MAX_RELATED_ENTRIES = 8
const RELATED_CANDIDATES = 200
const MAX_DESCRIPTION_LENGTH = 220
// Nama merek dari judul link dipotong agar tetap ringkas sebagai judul halaman.
const MAX_BRAND_NAME_LENGTH = 60
// Kata kunci pencarian carikan.id yang memuat nama merek: kata yang benar-benar diketik orang,
// jadi juga kata yang mereka ketik di Google. Hanya yang dicari minimal dua kali dalam 90 hari.
const POPULAR_SEARCH_DAYS = 90
const MIN_POPULAR_SEARCHES = 2
const MAX_POPULAR_SEARCHES = 10
// Nama merek yang lebih pendek (mis. "id") akan cocok dengan hampir semua kata kunci.
const MIN_BRAND_TERM_LENGTH = 4
const MAX_RELATED_TOPICS = 12
const MAX_BRAND_ALIASES = 3
// Maksud pencarian yang ikut ditulis di judul halaman bila pengunjung memang mengetiknya bersama nama
// merek, mis. "dingdongtogel login". Urutan di sini adalah urutan tampilnya di judul.
const SEARCH_INTENTS = [
    { word: 'login', label: 'Login' },
    { word: 'daftar', label: 'Daftar' },
]

/**
 * Link yang boleh tampil di halaman publik sama dengan yang boleh tampil di pencarian: belum dihapus
 * dan tidak diblokir Nawala. Situs (grup) yang sudah dihapus dianggap tidak ada. Link yang belum masuk
 * situs ikut ke situs mereknya dengan aturan yang sama seperti statistik (lihat namedSite).
 */
const PUBLIC_DOMAINS_SQL = `
    FROM domains d
    LEFT JOIN sites s ON s.id = d.site_id AND s.deleted_at IS NULL
    ${NAMED_SITE_LATERAL_SQL}
    WHERE d.deleted_at IS NULL AND d.nawala_status IS DISTINCT FROM 'blocked'`

// Situs merek sebuah link: situs resminya, atau situs yang cocok dengan awal judulnya.
const SITE_ID_SQL = 'COALESCE(s.id, named_site.id)'

const DOMAIN_COLUMNS_SQL = `
    d.id, d.url, d.host, d.title, d.description, d.logo_url, d.is_promoted,
    ${SITE_ID_SQL} AS site_id, COALESCE(s.name, named_site.name) AS site_name,
    GREATEST(d.updated_at, COALESCE(d.last_crawled_at, d.updated_at)) AS modified_at`

// Link promosi lebih dulu, lalu yang paling lama terdaftar: deskripsi situs diambil dari link pertama.
const DOMAIN_ORDER_SQL = 'ORDER BY d.is_promoted DESC, d.id ASC'

type DomainRow = {
    id: number | string
    url: string
    host: string
    title: string
    description: string | null
    logo_url: string | null
    is_promoted: boolean
    site_id: number | string | null
    site_name: string | null
    modified_at: Date
}

export type DirectoryLink = {
    id: number
    url: string
    host: string
    title: string
    description: string
}

/**
 * Satu entri direktori = satu halaman /situs/{key}:
 * - site: situs (grup link) dengan slug namanya, mis. /situs/dingdongtogel;
 * - host: link tanpa situs di alamat utama sebuah host, mis. /situs/tokoku.com;
 * - link: link tanpa situs di halaman layanan bersama, mis. /situs/linklist.bio/danatoto. Satu host
 *   seperti linklist.bio memuat banyak merek berbeda, jadi setiap alamat mendapat halaman sendiri.
 * Kunci host dan alamat dipakai (bukan judul) karena tetap stabil walau judulnya berubah.
 */
export type DirectoryEntry = {
    kind: 'site' | 'host' | 'link'
    key: string
    name: string
    path: string
    description: string
    links: DirectoryLink[]
    lastModified: DateTime
}

export type DirectoryPage = { url: string; title: string; description: string }

export type DirectoryTag = { name: string; slug: string }

export type PopularSearch = { keyword: string; searches: number }

export type EntryDetail = {
    pages: DirectoryPage[]
    tags: DirectoryTag[]
    related: DirectoryEntry[]
    popularSearches: PopularSearch[]
    // Cara lain pengunjung menulis nama merek, mis. "dingdong togel" untuk DINGDONGTOGEL.
    aliases: string[]
    // Label maksud pencarian yang sering diketik bersama nama merek, mis. ["Login", "Daftar"].
    intents: string[]
    // Host alamat utama milik merek ini; host layanan bersama seperti linklist.bio tidak termasuk.
    brandHosts: string[]
}

export type EntryLookup =
    { kind: 'found'; entry: DirectoryEntry } | { kind: 'moved'; path: string } | { kind: 'missing' }

export type Paginated<T> = { items: T[]; page: number; lastPage: number; total: number }

export type TopicSummary = {
    name: string
    slug: string
    entryCount: number
    lastModified: DateTime
}

/**
 * Data publik carikan.id yang dibuka untuk mesin pencari: direktori situs, halaman per situs,
 * dan halaman per topik (tag). Semua halaman ini dirender di server, jadi terbaca tanpa JavaScript.
 */
export default class DirectoryService {
    async allEntries(): Promise<DirectoryEntry[]> {
        const [rows, siteSlugs] = await Promise.all([this.domainRows('', []), this.siteSlugs()])

        return sortByName(groupIntoEntries(rows, siteSlugs))
    }

    async directoryPage(page: number): Promise<Paginated<DirectoryEntry>> {
        return paginate(await this.allEntries(), page)
    }

    /**
     * Mencari entri dari alamat /situs/{key}. Alamat host yang semua link-nya ada di satu entri lain
     * (mis. sudah masuk situs) dialihkan ke entri itu, supaya satu merek hanya punya satu halaman.
     */
    async lookup(key: string): Promise<EntryLookup> {
        const normalizedKey = key.toLowerCase()
        const siteSlugs = await this.siteSlugs()

        if (normalizedKey.includes('.')) {
            const host = normalizedKey.split('/')[0]
            const rows = await this.domainRows('AND lower(d.host) = ?', [host])
            const entries = groupIntoEntries(rows, siteSlugs)
            const entry = entries.find((candidate) => candidate.key === normalizedKey)

            if (entry) {
                return { kind: 'found', entry }
            }

            // Alamat link yang ternyata milik situs merek (mis. linklist.bio/hokijitu) dialihkan ke situsnya.
            const owner = entries.find((candidate) =>
                candidate.links.some((link) => addressKeyOf(link.url, link.host) === normalizedKey)
            )

            if (owner) {
                return { kind: 'moved', path: owner.path }
            }

            return normalizedKey === host && entries.length === 1
                ? { kind: 'moved', path: entries[0].path }
                : { kind: 'missing' }
        }

        const siteId = [...siteSlugs].find(([, slug]) => slug === normalizedKey)?.[0]

        if (siteId === undefined) {
            return { kind: 'missing' }
        }

        const rows = await this.domainRows(`AND ${SITE_ID_SQL} = ?`, [siteId])

        return rows.length > 0
            ? { kind: 'found', entry: groupIntoEntries(rows, siteSlugs)[0] }
            : { kind: 'missing' }
    }

    async detailOf(entry: DirectoryEntry): Promise<EntryDetail> {
        const domainIds = entry.links.map((link) => link.id)
        const [pages, tags, popularSearches] = await Promise.all([
            this.pagesOf(entry, domainIds),
            this.tagsOf(domainIds),
            this.popularSearchesOf(entry),
        ])

        return {
            pages,
            tags,
            popularSearches,
            aliases: aliasesOf(entry, popularSearches),
            intents: intentsOf([
                ...popularSearches.map((search) => search.keyword),
                ...tags.map((tag) => tag.name),
            ]),
            brandHosts: brandHostsOf(entry),
            related: await this.relatedTo(entry, domainIds),
        }
    }

    async tagBySlug(slug: string): Promise<DirectoryTag | null> {
        const tag = await db
            .from('tags')
            .select('name', 'slug')
            .where('slug', slug.toLowerCase())
            .first()

        return tag ? { name: tag.name, slug: tag.slug } : null
    }

    async topicPage(tag: DirectoryTag, page: number): Promise<Paginated<DirectoryEntry>> {
        const [rows, siteSlugs] = await Promise.all([
            this.domainRows(
                'AND EXISTS (SELECT 1 FROM domain_tag dt JOIN tags t ON t.id = dt.tag_id WHERE dt.domain_id = d.id AND t.slug = ?)',
                [tag.slug]
            ),
            this.siteSlugs(),
        ])

        return paginate(sortByName(groupIntoEntries(rows, siteSlugs)), page)
    }

    // Untuk sitemap: hanya topik yang cukup isinya untuk diindeks.
    async indexedTopics(): Promise<TopicSummary[]> {
        return this.topicSummaries(MIN_INDEXED_TOPIC_ENTRIES)
    }

    // Untuk halaman /topik: semua topik yang punya situs publik, urut abjad.
    async allTopics(): Promise<TopicSummary[]> {
        return this.topicSummaries(1)
    }

    // Topik lain yang paling sering dipasang bersama topik ini (tautan antarhalaman topik).
    async relatedTopicsOf(tag: DirectoryTag): Promise<DirectoryTag[]> {
        const result = await db.rawQuery<{ rows: DirectoryTag[] }>(
            `SELECT other.name, other.slug
            ${PUBLIC_DOMAINS_SQL.replace(
                'FROM domains d',
                `FROM domains d
                JOIN domain_tag dt ON dt.domain_id = d.id
                JOIN tags t ON t.id = dt.tag_id
                JOIN domain_tag odt ON odt.domain_id = d.id AND odt.tag_id <> dt.tag_id
                JOIN tags other ON other.id = odt.tag_id`
            )}
                AND t.slug = ?
            GROUP BY other.id, other.name, other.slug
            ORDER BY COUNT(DISTINCT d.id) DESC, other.name ASC
            LIMIT ?`,
            [tag.slug, MAX_RELATED_TOPICS]
        )

        return result.rows
    }

    private async topicSummaries(minEntries: number): Promise<TopicSummary[]> {
        const entryKeySql = `COALESCE('site:' || ${SITE_ID_SQL}, 'link:' || lower(split_part(d.url, '://', 2)))`
        const result = await db.rawQuery<{
            rows: { name: string; slug: string; entry_count: string; modified_at: Date }[]
        }>(
            `SELECT t.name, t.slug,
                COUNT(DISTINCT ${entryKeySql}) AS entry_count,
                MAX(GREATEST(d.updated_at, COALESCE(d.last_crawled_at, d.updated_at))) AS modified_at
            ${PUBLIC_DOMAINS_SQL.replace('FROM domains d', 'FROM domains d JOIN domain_tag dt ON dt.domain_id = d.id JOIN tags t ON t.id = dt.tag_id')}
            GROUP BY t.id, t.name, t.slug
            HAVING COUNT(DISTINCT ${entryKeySql}) >= ?
            ORDER BY t.name`,
            [minEntries]
        )

        return result.rows.map((row) => ({
            name: row.name,
            slug: row.slug,
            entryCount: Number(row.entry_count),
            lastModified: DateTime.fromJSDate(row.modified_at),
        }))
    }

    /**
     * Kata kunci pencarian carikan.id yang memuat nama merek situs ini (mis. "dingdongtogel login"),
     * dibandingkan tanpa spasi dan tanda baca seperti compactText. Datanya jumlah harian tanpa
     * catatan siapa yang mencari.
     */
    private async popularSearchesOf(entry: DirectoryEntry): Promise<PopularSearch[]> {
        const terms = brandTermsOf(entry)

        if (terms.length === 0) {
            return []
        }

        const since = DateTime.now()
            .setZone('Asia/Jakarta')
            .minus({ days: POPULAR_SEARCH_DAYS })
            .toISODate()
        const result = await db.rawQuery<{ rows: { keyword: string; searches: string }[] }>(
            `SELECT keyword, SUM(searches) AS searches FROM search_keyword_stats
            WHERE searched_on >= ?
                AND regexp_replace(lower(keyword), '[^[:alnum:]]', '', 'g') LIKE ANY(?)
            GROUP BY keyword
            HAVING SUM(searches) >= ?
            ORDER BY SUM(searches) DESC, keyword ASC
            LIMIT ?`,
            [since, terms.map((term) => `%${term}%`), MIN_POPULAR_SEARCHES, MAX_POPULAR_SEARCHES]
        )

        return mergeSameKeywords(result.rows)
    }

    private async domainRows(condition: string, bindings: unknown[]): Promise<DomainRow[]> {
        const result = await db.rawQuery<{ rows: DomainRow[] }>(
            `SELECT ${DOMAIN_COLUMNS_SQL} ${PUBLIC_DOMAINS_SQL} ${condition} ${DOMAIN_ORDER_SQL}`,
            bindings
        )

        return result.rows
    }

    /**
     * Slug setiap situs yang punya link publik. Situs yang lebih dulu dibuat mendapat slug polos;
     * nama yang slug-nya bentrok (mis. "Toko A" dan "toko-a") diberi akhiran id agar tetap unik.
     */
    private async siteSlugs(): Promise<Map<number, string>> {
        const result = await db.rawQuery<{ rows: { id: number | string; name: string }[] }>(
            `SELECT DISTINCT ${SITE_ID_SQL} AS id, COALESCE(s.name, named_site.name) AS name
            ${PUBLIC_DOMAINS_SQL} AND ${SITE_ID_SQL} IS NOT NULL
            ORDER BY id`
        )
        const slugs = new Map<number, string>()
        const used = new Set<string>()

        for (const row of result.rows) {
            const base = slugOf(row.name)
            const slug = base !== '' && !used.has(base) ? base : `${base || 'situs'}-${row.id}`

            used.add(slug)
            slugs.set(Number(row.id), slug)
        }

        return slugs
    }

    private async pagesOf(entry: DirectoryEntry, domainIds: number[]): Promise<DirectoryPage[]> {
        const result = await db.rawQuery<{
            rows: { url: string; title: string; description: string | null }[]
        }>(
            `SELECT p.url, p.title, p.description FROM pages p
            WHERE p.domain_id = ANY(?) AND p.http_status BETWEEN 200 AND 299
                AND btrim(COALESCE(p.title, '')) <> ''
            ORDER BY p.crawled_at DESC, p.id ASC
            LIMIT ?`,
            [domainIds, PAGE_CANDIDATES]
        )

        // Beranda setiap link sudah tampil di daftar alamat, jadi tidak diulang sebagai halaman.
        const seenUrls = new Set(entry.links.map((link) => comparableUrl(link.url)))
        const seenTitles = new Set<string>()
        const pages: DirectoryPage[] = []

        for (const row of result.rows) {
            const url = comparableUrl(row.url)
            const title = row.title.trim()
            const titleKey = title.toLowerCase()

            if (seenUrls.has(url) || seenTitles.has(titleKey)) {
                continue
            }

            seenUrls.add(url)
            seenTitles.add(titleKey)
            pages.push({
                url: row.url,
                title,
                description: shorten(row.description ?? '', MAX_DESCRIPTION_LENGTH),
            })

            if (pages.length === MAX_PAGES_PER_ENTRY) {
                break
            }
        }

        return pages
    }

    private async tagsOf(domainIds: number[]): Promise<DirectoryTag[]> {
        const result = await db.rawQuery<{ rows: DirectoryTag[] }>(
            `SELECT DISTINCT t.name, t.slug FROM tags t
            JOIN domain_tag dt ON dt.tag_id = t.id
            WHERE dt.domain_id = ANY(?)
            ORDER BY t.name`,
            [domainIds]
        )

        return result.rows
    }

    // Situs terkait = situs lain yang berbagi tag terbanyak dengan situs ini.
    private async relatedTo(entry: DirectoryEntry, domainIds: number[]): Promise<DirectoryEntry[]> {
        const result = await db.rawQuery<{ rows: (DomainRow & { shared_tags: string })[] }>(
            `SELECT ${DOMAIN_COLUMNS_SQL}, COUNT(DISTINCT dt.tag_id) AS shared_tags
            ${PUBLIC_DOMAINS_SQL.replace('FROM domains d', 'FROM domains d JOIN domain_tag dt ON dt.domain_id = d.id')}
                AND dt.tag_id IN (SELECT tag_id FROM domain_tag WHERE domain_id = ANY(?))
                AND NOT (d.id = ANY(?))
            GROUP BY d.id, s.id, s.name, named_site.id, named_site.name
            ORDER BY shared_tags DESC, d.id ASC
            LIMIT ?`,
            [domainIds, domainIds, RELATED_CANDIDATES]
        )

        const entries = groupIntoEntries(result.rows, await this.siteSlugs())

        return entries.filter((related) => related.key !== entry.key).slice(0, MAX_RELATED_ENTRIES)
    }
}

/**
 * Mengelompokkan link menjadi entri direktori dengan urutan kemunculan pertama dipertahankan.
 */
function groupIntoEntries(rows: DomainRow[], siteSlugs: Map<number, string>): DirectoryEntry[] {
    const entries = new Map<string, DirectoryEntry>()

    for (const row of rows) {
        const siteSlug = row.site_id === null ? undefined : siteSlugs.get(Number(row.site_id))
        const addressKey = addressKeyOf(row.url, row.host)
        const kind = siteSlug ? 'site' : addressKey.includes('/') ? 'link' : 'host'
        const key = siteSlug ?? addressKey
        const modified = DateTime.fromJSDate(row.modified_at)
        const link: DirectoryLink = {
            id: Number(row.id),
            url: row.url,
            host: row.host,
            title: row.title.trim() || row.host,
            description: shorten(row.description ?? '', MAX_DESCRIPTION_LENGTH),
        }
        const existing = entries.get(key)

        if (existing) {
            existing.links.push(link)
            existing.description ||= link.description
            existing.lastModified = DateTime.max(existing.lastModified, modified) ?? modified
            continue
        }

        entries.set(key, {
            kind,
            key,
            name:
                kind === 'site'
                    ? (row.site_name ?? key)
                    : kind === 'link'
                      ? brandNameOf(link.title, key)
                      : key,
            path: pathOf(key),
            description: link.description,
            links: [link],
            lastModified: modified,
        })
    }

    return [...entries.values()]
}

/**
 * Kunci halaman link tanpa situs: host saja untuk alamat utama (https://tokoku.com/), atau host + jalur
 * untuk halaman di layanan bersama (https://linklist.bio/DanaToto -> linklist.bio/danatoto).
 */
function addressKeyOf(url: string, host: string): string {
    const hostKey = host.toLowerCase()
    let path = ''

    try {
        path = new URL(url).pathname
    } catch {
        return hostKey
    }

    const segments = path
        .split('/')
        .map((segment) => safeDecode(segment).trim().toLowerCase())
        .filter((segment) => segment !== '')

    return segments.length === 0 ? hostKey : [hostKey, ...segments].join('/')
}

function safeDecode(segment: string): string {
    try {
        return decodeURIComponent(segment)
    } catch {
        return segment
    }
}

/**
 * Nama merek dari judul link di layanan bersama: bagian sebelum pemisah pertama,
 * mis. "DANATOTO – Bandar Togel Online" -> "DANATOTO". Judul tanpa pemisah dipakai utuh.
 */
function brandNameOf(title: string, fallback: string): string {
    const [head] = title.split(/\s+[–—|:-]\s+|\s*\|\s*/)
    const name = head.trim().length >= 2 ? head.trim() : title.trim()

    return name === '' ? fallback : shorten(name, MAX_BRAND_NAME_LENGTH)
}

/**
 * Nama merek sebuah entri dalam bentuk ringkas (huruf kecil tanpa spasi/tanda baca): nama entri,
 * nama merek dari judul link pertamanya, dan nama host alamat utama tanpa "www." dan akhiran domain.
 */
function brandTermsOf(entry: DirectoryEntry): string[] {
    const hostStems = brandHostsOf(entry).map((host) => host.replace(/^www\./, '').split('.')[0])
    const names = [
        entry.kind === 'host' ? '' : entry.name,
        brandNameOf(entry.links[0].title, ''),
        ...hostStems,
    ]

    return [...new Set(names.map(compactText))].filter(
        (term) => term.length >= MIN_BRAND_TERM_LENGTH
    )
}

// Host layanan bersama (mis. linklist.bio) bukan nama merek, jadi hanya host alamat utama yang dipakai.
function brandHostsOf(entry: DirectoryEntry): string[] {
    const hosts = entry.links
        .filter((link) => !addressKeyOf(link.url, link.host).includes('/'))
        .map((link) => link.host.toLowerCase())

    return [...new Set(hosts)]
}

/**
 * Tanda baca salah ketik di ujung kata kunci dibuang (mis. "depobos\\" -> "depobos"), lalu kata kunci
 * yang menjadi sama dijumlahkan agar tidak tampil dua kali.
 */
function mergeSameKeywords(rows: { keyword: string; searches: string }[]): PopularSearch[] {
    const totals = new Map<string, number>()

    for (const row of rows) {
        const keyword = row.keyword.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

        totals.set(keyword, (totals.get(keyword) ?? 0) + Number(row.searches))
    }

    return [...totals]
        .map(([keyword, searches]) => ({ keyword, searches }))
        .sort((first, second) => second.searches - first.searches)
}

/**
 * Kata kunci populer yang sama persis dengan nama entri bila spasi dan tanda bacanya diabaikan,
 * mis. "dana toto" untuk DANATOTO. Diurutkan dari yang paling sering dicari.
 */
function aliasesOf(entry: DirectoryEntry, searches: PopularSearch[]): string[] {
    const name = compactText(entry.name)
    const aliases = searches
        .map((search) => search.keyword.replace(/\s+/g, ' ').trim().toLowerCase())
        .filter((keyword) => compactText(keyword) === name && keyword !== entry.name.toLowerCase())

    return [...new Set(aliases)].slice(0, MAX_BRAND_ALIASES)
}

/**
 * Maksud pencarian dari kata kunci pengunjung dan tag yang dipasang pemiliknya, mis. tag
 * "login latoto" berarti halaman login memang bagian dari situs itu.
 */
function intentsOf(phrases: string[]): string[] {
    const words = new Set(
        phrases.flatMap((phrase) => phrase.toLowerCase().split(/[^\p{L}\p{N}]+/u))
    )

    return SEARCH_INTENTS.filter((intent) => words.has(intent.word)).map((intent) => intent.label)
}

function pathOf(key: string): string {
    return `/situs/${key.split('/').map(encodeURIComponent).join('/')}`
}

function sortByName(entries: DirectoryEntry[]): DirectoryEntry[] {
    return entries.sort((first, second) =>
        first.name.localeCompare(second.name, 'id', { sensitivity: 'base', numeric: true })
    )
}

function paginate<T>(items: T[], page: number): Paginated<T> {
    const lastPage = Math.max(1, Math.ceil(items.length / DIRECTORY_PAGE_SIZE))
    const start = (page - 1) * DIRECTORY_PAGE_SIZE

    return {
        items: items.slice(start, start + DIRECTORY_PAGE_SIZE),
        page,
        lastPage,
        total: items.length,
    }
}

// "https://a.com/" dan "http://a.com" dianggap alamat yang sama.
function comparableUrl(url: string): string {
    return url
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '')
        .toLowerCase()
}

// Dipotong di batas kata agar cuplikan tidak berhenti di tengah kata.
function shorten(text: string, limit: number): string {
    const clean = text.replace(/\s+/g, ' ').trim()

    if (clean.length <= limit) {
        return clean
    }

    const cut = clean.slice(0, limit)
    const lastSpace = cut.lastIndexOf(' ')

    return `${(lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:]+$/, '')}…`
}

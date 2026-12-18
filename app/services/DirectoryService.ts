import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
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

/**
 * Link yang boleh tampil di halaman publik sama dengan yang boleh tampil di pencarian: belum dihapus
 * dan tidak diblokir Nawala. Situs (grup) yang sudah dihapus dianggap tidak ada.
 */
const PUBLIC_DOMAINS_SQL = `
    FROM domains d
    LEFT JOIN sites s ON s.id = d.site_id AND s.deleted_at IS NULL
    WHERE d.deleted_at IS NULL AND d.nawala_status IS DISTINCT FROM 'blocked'`

const DOMAIN_COLUMNS_SQL = `
    d.id, d.url, d.host, d.title, d.description, d.logo_url, d.is_promoted,
    s.id AS site_id, s.name AS site_name,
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
 * Satu entri direktori = satu halaman /situs/{key}. Situs (grup link) memakai slug namanya;
 * link yang belum masuk situs dikelompokkan per host, karena host stabil walau judulnya berubah.
 */
export type DirectoryEntry = {
    kind: 'site' | 'host'
    key: string
    name: string
    path: string
    description: string
    links: DirectoryLink[]
    lastModified: DateTime
}

export type DirectoryPage = { url: string; title: string; description: string }

export type DirectoryTag = { name: string; slug: string }

export type EntryDetail = {
    pages: DirectoryPage[]
    tags: DirectoryTag[]
    related: DirectoryEntry[]
}

export type EntryLookup =
    { kind: 'found'; entry: DirectoryEntry } | { kind: 'moved'; path: string } | { kind: 'missing' }

export type Paginated<T> = { items: T[]; page: number; lastPage: number; total: number }

export type TopicSummary = { slug: string; entryCount: number; lastModified: DateTime }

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
     * Mencari entri dari alamat /situs/{key}. Host yang semua link-nya sudah masuk situs dialihkan
     * ke halaman situs itu, supaya satu merek hanya punya satu halaman.
     */
    async lookup(key: string): Promise<EntryLookup> {
        const normalizedKey = key.toLowerCase()
        const siteSlugs = await this.siteSlugs()

        if (normalizedKey.includes('.')) {
            const rows = await this.domainRows('AND lower(d.host) = ?', [normalizedKey])
            const looseRows = rows.filter((row) => row.site_id === null)

            if (looseRows.length > 0) {
                return { kind: 'found', entry: groupIntoEntries(looseRows, siteSlugs)[0] }
            }

            const movedSlug = rows.length > 0 ? siteSlugs.get(Number(rows[0].site_id)) : undefined

            return movedSlug ? { kind: 'moved', path: pathOf(movedSlug) } : { kind: 'missing' }
        }

        const siteId = [...siteSlugs].find(([, slug]) => slug === normalizedKey)?.[0]

        if (siteId === undefined) {
            return { kind: 'missing' }
        }

        const rows = await this.domainRows('AND s.id = ?', [siteId])

        return rows.length > 0
            ? { kind: 'found', entry: groupIntoEntries(rows, siteSlugs)[0] }
            : { kind: 'missing' }
    }

    async detailOf(entry: DirectoryEntry): Promise<EntryDetail> {
        const domainIds = entry.links.map((link) => link.id)
        const [pages, tags] = await Promise.all([
            this.pagesOf(entry, domainIds),
            this.tagsOf(domainIds),
        ])

        return { pages, tags, related: await this.relatedTo(entry, domainIds) }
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
        const result = await db.rawQuery<{
            rows: { slug: string; entry_count: string; modified_at: Date }[]
        }>(
            `SELECT t.slug,
                COUNT(DISTINCT COALESCE('site:' || s.id, 'host:' || lower(d.host))) AS entry_count,
                MAX(GREATEST(d.updated_at, COALESCE(d.last_crawled_at, d.updated_at))) AS modified_at
            ${PUBLIC_DOMAINS_SQL.replace('FROM domains d', 'FROM domains d JOIN domain_tag dt ON dt.domain_id = d.id JOIN tags t ON t.id = dt.tag_id')}
            GROUP BY t.id, t.slug
            HAVING COUNT(DISTINCT COALESCE('site:' || s.id, 'host:' || lower(d.host))) >= ?
            ORDER BY t.slug`,
            [MIN_INDEXED_TOPIC_ENTRIES]
        )

        return result.rows.map((row) => ({
            slug: row.slug,
            entryCount: Number(row.entry_count),
            lastModified: DateTime.fromJSDate(row.modified_at),
        }))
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
            `SELECT DISTINCT s.id, s.name ${PUBLIC_DOMAINS_SQL} AND s.id IS NOT NULL ORDER BY s.id`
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
            GROUP BY d.id, s.id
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
        const key = siteSlug ?? row.host.toLowerCase()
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
            kind: siteSlug ? 'site' : 'host',
            key,
            name: siteSlug ? (row.site_name ?? key) : key,
            path: pathOf(key),
            description: link.description,
            links: [link],
            lastModified: modified,
        })
    }

    return [...entries.values()]
}

function pathOf(key: string): string {
    return `/situs/${encodeURIComponent(key)}`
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

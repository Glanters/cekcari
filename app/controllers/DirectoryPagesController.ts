import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { DateTime } from 'luxon'
import { seo } from '#config/cekcari'
import SpaPagesController from '#controllers/SpaPagesController'
import DirectoryService, {
    type DirectoryEntry,
    type EntryDetail,
    type DirectoryPage,
    MIN_INDEXED_TOPIC_ENTRIES,
    type Paginated,
} from '#services/DirectoryService'
import {
    type PageSeo,
    limitText,
    siteMetaOf,
    structuredDataJson,
    withIndexingPolicy,
} from '#support/pageMeta'
import { canonicalUrlOf } from '#support/searchDomains'

const PAGE_QUERY = 'halaman'
const MAX_TITLE_CORE = 55
const MAX_META_DESCRIPTION = 160
// Nomor halaman di sekitar halaman aktif yang ditampilkan; halaman pertama dan terakhir selalu ada.
const PAGE_LINK_RADIUS = 2

type Crumb = { name: string; url: string | null }

type LinkGroup = {
    title: string
    description: string
    links: { url: string; host: string; displayUrl: string; ownTitle: string }[]
}

/**
 * Halaman publik dari isi database carikan.id: direktori semua situs, satu halaman per situs, dan
 * halaman per topik. Dirender lengkap di server (tanpa JavaScript) agar mudah dibaca Google.
 */
@inject()
export default class DirectoryPagesController {
    constructor(private directory: DirectoryService) {}

    async index(ctx: HttpContext) {
        const page = pageNumberOf(ctx)

        if (page === null) {
            return this.notFound(ctx)
        }

        const result = await this.directory.directoryPage(page)

        if (page > result.lastPage) {
            return this.notFound(ctx)
        }

        const base = canonicalUrlOf(ctx.request.hostname() ?? '')
        const path = pagedPath('/situs', page)
        const pageSuffix = page > 1 ? ` — halaman ${page}` : ''

        return this.renderList(ctx, {
            seo: {
                title: `Daftar situs dan link terbaru A–Z${pageSuffix} — ${seo.siteName}`,
                description: `Daftar ${result.total.toLocaleString('id-ID')} situs yang terdaftar di ${seo.siteName}, urut abjad, lengkap dengan link terbaru, alamat, dan halaman-halamannya.`,
                canonical: `${base}${path}`,
                robots: 'index, follow',
                structuredData: collectionData(base, path, 'Direktori situs', [
                    { name: 'Beranda', url: '/' },
                    { name: 'Direktori situs', url: null },
                ]),
            },
            heading: 'Direktori situs',
            lead: `${result.total.toLocaleString('id-ID')} situs terdaftar di ${seo.siteName}, urut abjad.`,
            emptyMessage: 'Belum ada situs yang terdaftar.',
            breadcrumbs: [
                { name: 'Beranda', url: '/' },
                { name: 'Direktori situs', url: null },
            ],
            result,
            basePath: '/situs',
        })
    }

    async show(ctx: HttpContext) {
        // Alamat link di layanan bersama punya beberapa segmen, mis. /situs/linklist.bio/danatoto.
        const segments: string[] = ctx.params['*'] ?? []
        const key = segments.join('/')
        const lookup = await this.directory.lookup(key)

        if (lookup.kind === 'missing') {
            return this.notFound(ctx)
        }

        if (lookup.kind === 'moved') {
            return ctx.response.redirect().status(301).toPath(lookup.path)
        }

        const { entry } = lookup

        // Satu alamat untuk satu situs: huruf besar atau slug lama dialihkan permanen ke alamat bakunya.
        if (key !== entry.key) {
            return ctx.response.redirect().status(301).toPath(entry.path)
        }

        const detail = await this.directory.detailOf(entry)
        const base = canonicalUrlOf(ctx.request.hostname() ?? '')
        const breadcrumbs: Crumb[] = [
            { name: 'Beranda', url: '/' },
            { name: 'Direktori situs', url: '/situs' },
            { name: entry.name, url: null },
        ]

        return ctx.view.render('directory/show', {
            ...this.layoutData(ctx),
            page: withIndexingPolicy(ctx, {
                title: `${limitText(titleCoreOf(entry, detail), MAX_TITLE_CORE)} — ${seo.siteName}`,
                description: metaDescriptionOf(entry, detail),
                canonical: `${base}${entry.path}`,
                robots: 'index, follow',
                structuredData: entryData(base, entry, breadcrumbs, detail),
            }),
            breadcrumbs,
            entry: presentEntry(entry),
            lead: leadOf(entry, detail),
            linkGroups: linkGroupsOf(entry),
            pages: presentPages(detail.pages, entry),
            tags: detail.tags.map((tag) => ({ name: tag.name, path: topicPathOf(tag.slug) })),
            related: detail.related.map(presentEntry),
            popularSearches: detail.popularSearches.map((search) => ({
                keyword: search.keyword,
                path: `/cari?q=${encodeURIComponent(search.keyword)}`,
            })),
        })
    }

    // Daftar semua topik: pintu masuk perayap ke setiap halaman topik.
    async topics(ctx: HttpContext) {
        const topics = await this.directory.allTopics()
        const base = canonicalUrlOf(ctx.request.hostname() ?? '')
        const breadcrumbs: Crumb[] = [
            { name: 'Beranda', url: '/' },
            { name: 'Topik', url: null },
        ]

        return ctx.view.render('directory/topics', {
            ...this.layoutData(ctx),
            page: withIndexingPolicy(ctx, {
                title: `Topik situs — ${seo.siteName}`,
                description: limitText(
                    `Jelajahi ${topics.length.toLocaleString('id-ID')} topik situs di ${seo.siteName}: ${topics
                        .slice(0, 12)
                        .map((topic) => topic.name)
                        .join(', ')}.`,
                    MAX_META_DESCRIPTION
                ),
                canonical: `${base}/topik`,
                robots: 'index, follow',
                structuredData: collectionData(base, '/topik', 'Topik situs', breadcrumbs),
            }),
            breadcrumbs,
            topics: topics.map((topic) => ({
                name: topic.name,
                path: topicPathOf(topic.slug),
                entryCount: topic.entryCount,
            })),
        })
    }

    async topic(ctx: HttpContext) {
        const page = pageNumberOf(ctx)
        const tag = await this.directory.tagBySlug(String(ctx.params.slug))

        if (page === null || tag === null) {
            return this.notFound(ctx)
        }

        if (ctx.params.slug !== tag.slug) {
            return ctx.response.redirect().status(301).toPath(topicPathOf(tag.slug))
        }

        const [result, relatedTopics] = await Promise.all([
            this.directory.topicPage(tag, page),
            this.directory.relatedTopicsOf(tag),
        ])

        if (result.total === 0 || page > result.lastPage) {
            return this.notFound(ctx)
        }

        const base = canonicalUrlOf(ctx.request.hostname() ?? '')
        const basePath = topicPathOf(tag.slug)
        const path = pagedPath(basePath, page)
        const pageSuffix = page > 1 ? ` — halaman ${page}` : ''
        const heading = topicHeadingOf(tag.name)

        return this.renderList(ctx, {
            seo: {
                title: `${limitText(`${heading}: ${result.total.toLocaleString('id-ID')} situs dan link terbaru`, MAX_TITLE_CORE)}${pageSuffix} — ${seo.siteName}`,
                description: `${result.total.toLocaleString('id-ID')} situs dengan topik ${tag.name} di ${seo.siteName}, lengkap dengan alamat dan halaman-halamannya.`,
                canonical: `${base}${path}`,
                // Topik yang isinya terlalu sedikit tidak diindeks agar tidak dianggap halaman tipis.
                robots:
                    result.total >= MIN_INDEXED_TOPIC_ENTRIES ? 'index, follow' : 'noindex, follow',
                structuredData: collectionData(base, path, heading, [
                    { name: 'Beranda', url: '/' },
                    { name: 'Topik', url: '/topik' },
                    { name: tag.name, url: null },
                ]),
            },
            heading,
            lead: `${result.total.toLocaleString('id-ID')} situs di ${seo.siteName} dengan topik ${tag.name}.`,
            emptyMessage: '',
            breadcrumbs: [
                { name: 'Beranda', url: '/' },
                { name: 'Topik', url: '/topik' },
                { name: tag.name, url: null },
            ],
            result,
            basePath,
            relatedTopics: relatedTopics.map((related) => ({
                name: related.name,
                path: topicPathOf(related.slug),
            })),
        })
    }

    private renderList(
        ctx: HttpContext,
        options: {
            seo: PageSeo
            heading: string
            lead: string
            emptyMessage: string
            breadcrumbs: Crumb[]
            result: Paginated<DirectoryEntry>
            basePath: string
            relatedTopics?: { name: string; path: string }[]
        }
    ) {
        return ctx.view.render('directory/index', {
            ...this.layoutData(ctx),
            page: withIndexingPolicy(ctx, options.seo),
            heading: options.heading,
            lead: options.lead,
            emptyMessage: options.emptyMessage,
            breadcrumbs: options.breadcrumbs,
            entries: options.result.items.map(presentEntry),
            pagination: paginationOf(options.result, options.basePath),
            relatedTopics: options.relatedTopics ?? [],
        })
    }

    private layoutData(ctx: HttpContext) {
        const stem = seo.siteName.slice(0, seo.siteName.indexOf('.'))

        return {
            site: siteMetaOf(ctx),
            isInstallable: true,
            brand: { stem, suffix: seo.siteName.slice(stem.length) },
            year: DateTime.now().setZone('Asia/Jakarta').year,
        }
    }

    // Alamat yang tidak ada dijawab 404 sungguhan dengan halaman "tidak ditemukan" yang sama seperti SPA.
    private notFound(ctx: HttpContext) {
        return new SpaPagesController().searchNotFound(ctx)
    }
}

// Nomor halaman dari ?halaman=; null bila bukan bilangan bulat positif (dijawab 404, bukan halaman kosong).
function pageNumberOf(ctx: HttpContext): number | null {
    const raw = ctx.request.qs()[PAGE_QUERY]

    if (raw === undefined) {
        return 1
    }

    return typeof raw === 'string' && /^[1-9]\d{0,5}$/.test(raw) ? Number(raw) : null
}

function pagedPath(basePath: string, page: number): string {
    return page > 1 ? `${basePath}?${PAGE_QUERY}=${page}` : basePath
}

function topicPathOf(slug: string): string {
    return `/topik/${encodeURIComponent(slug)}`
}

// Topik yang namanya sudah diawali "situs" tidak diberi kata itu lagi ("Daftar situs situs terpercaya").
function topicHeadingOf(name: string): string {
    return /^situs(\s|$)/i.test(name) ? `Daftar ${name}` : `Daftar situs ${name}`
}

function paginationOf(result: Paginated<DirectoryEntry>, basePath: string) {
    const numbers = new Set([1, result.lastPage])

    for (
        let number = result.page - PAGE_LINK_RADIUS;
        number <= result.page + PAGE_LINK_RADIUS;
        number++
    ) {
        if (number >= 1 && number <= result.lastPage) {
            numbers.add(number)
        }
    }

    return {
        lastPage: result.lastPage,
        previousUrl: result.page > 1 ? pagedPath(basePath, result.page - 1) : null,
        nextUrl: result.page < result.lastPage ? pagedPath(basePath, result.page + 1) : null,
        links: [...numbers]
            .sort((first, second) => first - second)
            .map((number) => ({
                number,
                url: pagedPath(basePath, number),
                isCurrent: number === result.page,
            })),
    }
}

function presentEntry(entry: DirectoryEntry) {
    const linkCount = entry.links.length

    return {
        name: entry.name,
        path: entry.path,
        initial: [...entry.name.replace(/^(https?:\/\/)?(www\.)?/i, '')][0]?.toUpperCase() ?? '?',
        description: entry.description,
        summary: `${linkCount} alamat`,
        modifiedIso: entry.lastModified.toISO(),
        modifiedLabel: entry.lastModified
            .setZone('Asia/Jakarta')
            .setLocale('id')
            .toFormat('d LLLL yyyy'),
    }
}

/**
 * Alamat dengan deskripsi yang sama (cermin satu situs) digabung menjadi satu kelompok, supaya teksnya
 * tampil sekali saja: halaman yang mengulang satu paragraf puluhan kali dinilai tipis oleh Google.
 * Deskripsi yang sudah tampil di pembuka halaman juga tidak diulang.
 */
function linkGroupsOf(entry: DirectoryEntry): LinkGroup[] {
    const groups = new Map<string, LinkGroup>()

    for (const link of entry.links) {
        const key = comparableText(link.description || link.title)
        const group = groups.get(key) ?? {
            title: link.title,
            description: isSameText(link.description, entry.description) ? '' : link.description,
            links: [],
        }

        group.links.push({
            url: link.url,
            host: link.host,
            displayUrl: displayUrlOf(link.url),
            // Judul hanya ditulis di baris alamat bila menambah keterangan.
            ownTitle:
                isSameText(link.title, group.title) || isSameText(link.title, link.host)
                    ? ''
                    : link.title,
        })
        groups.set(key, group)
    }

    // Judul yang hanya berisi satu host tidak mewakili alamat lain di kelompoknya.
    return [...groups.values()].map((group) =>
        group.links.length > 1 && isSameText(group.title, group.links[0].host)
            ? { ...group, title: `Alamat lain ${entry.name}` }
            : group
    )
}

// Deskripsi halaman yang sama dengan deskripsi lain di halaman ini dikosongkan, judulnya tetap tampil.
function presentPages(pages: DirectoryPage[], entry: DirectoryEntry) {
    const shown = new Set(entry.links.map((link) => comparableText(link.description)))

    return pages.map((page) => {
        const key = comparableText(page.description)
        const isRepeated = shown.has(key)

        shown.add(key)

        return {
            ...page,
            description: isRepeated ? '' : page.description,
            displayUrl: displayUrlOf(page.url),
        }
    })
}

function isSameText(first: string, second: string): boolean {
    return comparableText(first) === comparableText(second)
}

function comparableText(text: string): string {
    return text.replace(/\s+/g, ' ').trim().toLowerCase()
}

// Alamat ditampilkan tanpa skema dan garis miring penutup, seperti di kartu hasil pencarian.
function displayUrlOf(url: string): string {
    return url.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
}

/**
 * Inti judul halaman situs. Judul memuat kata yang benar-benar diketik pengunjung: nama merek,
 * cara lain menulisnya (mis. "dana toto"), dan maksudnya (login/daftar) bila memang sering dicari.
 * Nama lain dilepas lebih dulu bila judul terlalu panjang agar nama dan maksudnya tetap utuh.
 */
function titleCoreOf(entry: DirectoryEntry, detail: EntryDetail): string {
    if (entry.kind === 'host') {
        return `${entry.name}: ${entry.links[0].title}`
    }

    const label =
        detail.intents.length > 0
            ? `Link ${detail.intents.join(' & ')} Terbaru`
            : 'Link Terbaru dan Alamat Situs'
    const alias = detail.aliases[0]
    const withAlias = alias === undefined ? null : `${entry.name} (${alias}): ${label}`

    return withAlias !== null && [...withAlias].length <= MAX_TITLE_CORE
        ? withAlias
        : `${entry.name}: ${label}`
}

// Kalimat pembuka halaman situs: nama merek beserta cara lain menulisnya dan jumlah alamatnya.
function leadOf(entry: DirectoryEntry, detail: EntryDetail): string {
    const aliasText =
        detail.aliases.length > 0
            ? `, juga dicari sebagai ${detail.aliases.map((alias) => `“${alias}”`).join(', ')}`
            : ''

    return `Link terbaru ${entry.name}${aliasText}: ${entry.links.length} alamat yang terdaftar di ${seo.siteName}.`
}

/**
 * Cuplikan Google: kalimat berisi nama merek, jumlah alamat, dan tanggal pembaruan lebih dulu, lalu
 * deskripsi dari pemiliknya atau topiknya selama masih muat. Entri host memakai deskripsi pemiliknya.
 */
function metaDescriptionOf(entry: DirectoryEntry, detail: EntryDetail): string {
    const topics = detail.tags.slice(0, 4).map((tag) => tag.name)
    const topicText = topics.length > 0 ? `Topik: ${topics.join(', ')}.` : ''
    const ownerText =
        entry.description === '' || /[.!?…]$/.test(entry.description)
            ? entry.description
            : `${entry.description}.`

    if (entry.kind === 'host' && ownerText !== '') {
        return limitText(appendIfFits(ownerText, topicText), MAX_META_DESCRIPTION)
    }

    const alias = detail.aliases[0] === undefined ? '' : ` (${detail.aliases[0]})`
    const updated = entry.lastModified
        .setZone('Asia/Jakarta')
        .setLocale('id')
        .toFormat('d LLLL yyyy')
    const lead = `Link terbaru ${entry.name}${alias}: ${entry.links.length} alamat terdaftar di ${seo.siteName}, diperbarui ${updated}.`

    return limitText(appendIfFits(appendIfFits(lead, ownerText), topicText), MAX_META_DESCRIPTION)
}

function appendIfFits(text: string, extra: string): string {
    const joined = extra === '' ? text : `${text} ${extra}`

    return [...joined].length <= MAX_META_DESCRIPTION ? joined : text
}

function breadcrumbData(base: string, pageUrl: string, crumbs: Crumb[]) {
    return {
        '@type': 'BreadcrumbList',
        '@id': `${pageUrl}#breadcrumb`,
        'itemListElement': crumbs.map((crumb, index) => ({
            '@type': 'ListItem',
            'position': index + 1,
            'name': crumb.name,
            'item': crumb.url === null ? pageUrl : `${base}${crumb.url}`,
        })),
    }
}

function collectionData(base: string, path: string, name: string, crumbs: Crumb[]): string {
    const pageUrl = `${base}${path}`

    return structuredDataJson({
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': 'CollectionPage',
                '@id': `${pageUrl}#webpage`,
                'url': pageUrl,
                'name': name,
                'inLanguage': 'id-ID',
                'isPartOf': { '@id': `${base}/#website` },
                'breadcrumb': { '@id': `${pageUrl}#breadcrumb` },
            },
            breadcrumbData(base, pageUrl, crumbs),
        ],
    })
}

function entryData(
    base: string,
    entry: DirectoryEntry,
    crumbs: Crumb[],
    detail: EntryDetail
): string {
    const pageUrl = `${base}${entry.path}`
    const keywords = [
        ...detail.tags.map((tag) => tag.name),
        ...detail.popularSearches.map((search) => search.keyword),
    ]
    const alternateNames = [
        ...detail.aliases,
        ...(detail.brandHosts.length > 1 ? detail.brandHosts : []),
    ]

    return structuredDataJson({
        '@context': 'https://schema.org',
        '@graph': [
            {
                '@type': 'WebPage',
                '@id': `${pageUrl}#webpage`,
                'url': pageUrl,
                'name': entry.name,
                'description': entry.description || undefined,
                'inLanguage': 'id-ID',
                'dateModified': entry.lastModified.toISO(),
                'keywords': keywords.length > 0 ? [...new Set(keywords)].join(', ') : undefined,
                'isPartOf': { '@id': `${base}/#website` },
                'breadcrumb': { '@id': `${pageUrl}#breadcrumb` },
                'about': {
                    '@type': 'WebSite',
                    'name': entry.name,
                    'url': entry.links[0].url,
                    'alternateName':
                        alternateNames.length > 0 ? [...new Set(alternateNames)] : undefined,
                },
            },
            breadcrumbData(base, pageUrl, crumbs),
        ],
    })
}

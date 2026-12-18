import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { DateTime } from 'luxon'
import { seo } from '#config/cekcari'
import SpaPagesController from '#controllers/SpaPagesController'
import DirectoryService, {
    type DirectoryEntry,
    type DirectoryLink,
    type DirectoryPage,
    type DirectoryTag,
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
                title: `Direktori situs${pageSuffix} — ${seo.siteName}`,
                description: `Daftar ${result.total.toLocaleString('id-ID')} situs yang terdaftar di ${seo.siteName}, urut abjad, lengkap dengan alamat dan halaman-halamannya.`,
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
        const titleCore =
            entry.kind !== 'host'
                ? `${entry.name}: link, alamat, dan halaman situs`
                : `${entry.name}: ${entry.links[0].title}`
        const breadcrumbs: Crumb[] = [
            { name: 'Beranda', url: '/' },
            { name: 'Direktori situs', url: '/situs' },
            { name: entry.name, url: null },
        ]

        return ctx.view.render('directory/show', {
            ...this.layoutData(ctx),
            page: withIndexingPolicy(ctx, {
                title: `${limitText(titleCore, MAX_TITLE_CORE)} — ${seo.siteName}`,
                description: metaDescriptionOf(entry, detail.pages.length, detail.tags),
                canonical: `${base}${entry.path}`,
                robots: 'index, follow',
                structuredData: entryData(base, entry, breadcrumbs, [
                    ...detail.tags.map((tag) => tag.name),
                    ...detail.popularSearches.map((search) => search.keyword),
                ]),
            }),
            breadcrumbs,
            entry: presentEntry(entry),
            links: entry.links.map(presentLink),
            pages: detail.pages.map(presentPage),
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
        const heading = `Situs tentang ${tag.name}`

        return this.renderList(ctx, {
            seo: {
                title: `${limitText(heading, MAX_TITLE_CORE)}${pageSuffix} — ${seo.siteName}`,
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

function presentLink(link: DirectoryLink) {
    return { ...link, displayUrl: displayUrlOf(link.url) }
}

function presentPage(page: DirectoryPage) {
    return { ...page, displayUrl: displayUrlOf(page.url) }
}

// Alamat ditampilkan tanpa skema dan garis miring penutup, seperti di kartu hasil pencarian.
function displayUrlOf(url: string): string {
    return url.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
}

/**
 * Deskripsi situs dari pemiliknya, ditambah topiknya bila masih ada ruang, supaya kata kunci topik
 * ikut tampil di cuplikan Google. Situs tanpa deskripsi mendapat kalimat dari data yang ada.
 */
function metaDescriptionOf(entry: DirectoryEntry, pageCount: number, tags: DirectoryTag[]): string {
    const topics = tags.slice(0, 4).map((tag) => tag.name)
    const topicText = topics.length > 0 ? ` Topik: ${topics.join(', ')}.` : ''

    if (entry.description !== '') {
        const sentence = /[.!?…]$/.test(entry.description)
            ? entry.description
            : `${entry.description}.`

        return limitText(
            sentence.length + topicText.length <= MAX_META_DESCRIPTION
                ? `${sentence}${topicText}`
                : entry.description,
            MAX_META_DESCRIPTION
        )
    }

    const pagesText = pageCount > 0 ? ` dan ${pageCount} halamannya` : ''

    return limitText(
        `Link dan alamat ${entry.name}${pagesText} yang terdaftar di ${seo.siteName}.${topicText}`,
        MAX_META_DESCRIPTION
    )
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
    keywords: string[]
): string {
    const pageUrl = `${base}${entry.path}`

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
                        entry.links.length > 1
                            ? [...new Set(entry.links.map((link) => link.host))]
                            : undefined,
                },
            },
            breadcrumbData(base, pageUrl, crumbs),
        ],
    })
}

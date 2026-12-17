import db from '@adonisjs/lucid/services/db'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import Domain from '#models/domain'
import SpellingCorrector from '#services/SpellingCorrector'
import { isTypoOf, textWords } from '#services/typoMatch'
import { compactText } from '#support/compactText'
import { type RelatedPage, distinctRelatedPages } from '#support/relatedPages'
import { variantDescription, variantTitle } from '#support/resultTextVariants'

// Penanda sorotan sengaja bukan tag HTML agar frontend tidak perlu merender HTML mentah.
export const HIGHLIGHT_START = '⟦'
export const HIGHLIGHT_END = '⟧'

/**
 * Kata kunci 3 huruf atau lebih juga cocok dengan kata yang diawalinya: "jutawan" menemukan
 * "jutawanbet" dan host "jutawan81605.com". Setiap leksem hasil websearch_to_tsquery ('kata') diberi
 * ":*"; kata yang lebih pendek tetap harus sama persis agar "a" tidak cocok dengan semua situs.
 */
const TS_QUERY =
    "to_tsquery('simple', regexp_replace(websearch_to_tsquery('simple', ?)::text," +
    String.raw` '''(([^'']|''''){3,})''', '''\1'':*', 'g'))`
// Kata kunci yang dirapatkan lebih pendek dari ini tidak dicari di dalam kata: "web" atau "top" akan
// cocok dengan terlalu banyak nama situs.
const COMPACT_MIN_LENGTH = 4
// Satu kata sepanjang ini atau lebih dianggap nama brand yang diketik lengkap (mis. "situstoto"). Kata
// yang lebih pendek ("toto", "kopi") terlalu umum untuk menyembunyikan situs yang cocok lewat tag atau halaman.
const BRAND_MIN_LENGTH = 6
const FUZZY_THRESHOLD = 0.4
// Jalan terakhir hanya menampilkan situs yang paling mirip, bukan semua situs yang kebetulan berbagi
// satu kata umum (mis. ratusan situs bernama "togel ..." untuk pencarian "togel onlen").
const FUZZY_MAX_RESULTS = 30
// Calon yang diperiksa batas salah ketiknya; lebih banyak dari hasil karena sebagian akan tersaring.
const FUZZY_CANDIDATES = 200
const FUZZY_MAX_WORDS = 6
const FUZZY_MIN_WORD_LENGTH = 3
/**
 * Nilai tambah skor bila judul salah satu halaman situs cocok, setara ts_rank satu kata cocok di judul.
 * Sengaja tetap: ts_rank atas search_vector halaman harus membaca seluruh isi teksnya, dan situs cermin
 * dengan puluhan ribu halaman berjudul sama ("LINETOGEL - Situs Toto ...") membuat satu pencarian
 * makan waktu berdetik-detik.
 */
const PAGE_TITLE_SCORE = 0.06
const MAX_RELATED_PAGES = 3
// Kandidat lebih banyak dari yang ditampilkan, karena halaman yang isinya kembar dengan hasil lain dilewati.
const RELATED_PAGE_CANDIDATES = 8
const HEADLINE_OPTIONS = `StartSel=${HIGHLIGHT_START}, StopSel=${HIGHLIGHT_END}`

// Kata kunci ada di nama situs (judul) atau alamatnya (host), bukan tag atau halamannya.
const NAME_MATCH = `ts_filter(domains.search_vector, '{a,b}') @@ ${TS_QUERY}`

type RawCondition = { sql: string; bindings: string[] }

type DomainQuery = ModelQueryBuilderContract<typeof Domain, Domain>

export type { RelatedPage } from '#support/relatedPages'

export type SearchHit = {
    domain: Domain
    titleHighlight: string
    descriptionHighlight: string
    relatedPages: RelatedPage[]
}

export type SearchOutcome = {
    hits: SearchHit[]
    promoted: SearchHit | null
    isFuzzy: boolean
    // Tidak ada situs yang memuat semua kata, jadi yang tampil situs yang memuat sebagian katanya.
    isPartial: boolean
    // Kata kunci hasil koreksi salah ketik yang hasilnya sedang ditampilkan, atau null.
    correctedQuery: string | null
    pagination: { page: number; per_page: number; total: number; last_page: number }
}

type HeadlineRow = { id: number; title_highlight: string; description_highlight: string }

type DuplicateRankRow = { id: number; title_rank: number; description_rank: number }

type DisplayText = { id: number; title: string; description: string }

type RelatedPageRow = { domain_id: number; url: string; title: string | null; snippet: string }

export type SearchOptions = {
    // false bila pengunjung memilih "cari persis yang saya ketik".
    allowCorrection?: boolean
}

function keywordWords(keyword: string): string[] {
    return (keyword.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, FUZZY_MAX_WORDS)
}

// Kata pendek (mis. "di", "ke") terlalu banyak miripnya; dipakai hanya bila tidak ada kata lain.
function meaningfulWords(keyword: string): string[] {
    return keywordWords(keyword).filter((word) => word.length >= FUZZY_MIN_WORD_LENGTH)
}

/**
 * Kata keterangan yang ada di judul ratusan situs ("Bandar Togel Online Terbaik Terpercaya"). Cocok di
 * kata ini saja tidak berarti situsnya berkaitan, jadi tidak dipakai saat mencari sebagian kata:
 * "simcard terbaik" tidak boleh menampilkan semua situs yang "terbaik".
 */
const DESCRIPTIVE_WORDS = new Set([
    'terbaik',
    'terbaru',
    'termurah',
    'terpercaya',
    'terbesar',
    'terlengkap',
    'tercepat',
    'terpopuler',
    'terkenal',
    'termudah',
    'terupdate',
    'terbagus',
    'terlaris',
    'terhebat',
    'teraman',
    'terjamin',
    'terkini',
    'baik',
    'bagus',
    'murah',
    'baru',
    'gratis',
    'online',
    'aman',
    'cepat',
    'mudah',
    'lengkap',
    'populer',
    'paling',
    'hari',
    'ini',
    'cara',
    'harga',
    'review',
    'rekomendasi',
    'indonesia',
    'untuk',
    'dan',
    'yang',
    'dari',
    'dengan',
    'atau',
    'top',
    'best',
    'new',
    'free',
    'cheap',
    // Kata tanya dan kata sambung: "siapa juara moto gp" adalah pertanyaan, bukan nama situs.
    'siapa',
    'apa',
    'apakah',
    'bagaimana',
    'gimana',
    'kapan',
    'dimana',
    'mana',
    'berapa',
    'kenapa',
    'mengapa',
    'di',
    'ke',
    'ya',
    'yg',
    'the',
    'of',
])

// Lebih dari ini, kata kunci berupa kalimat atau pertanyaan; satu kata yang cocok tidak mewakilinya.
const PARTIAL_MAX_WORDS = 2

/**
 * Kata yang dipakai untuk mencari sebagian kata: kata isi tanpa kata keterangan, kata tanya, dan kata
 * sambung. Kosong bila kata kunci hanya satu kata (sudah dicoba oleh pencarian persis), hanya berisi kata
 * keterangan, atau berupa kalimat/pertanyaan dengan lebih dari PARTIAL_MAX_WORDS kata isi.
 */
export function partialSearchWords(keyword: string): string[] {
    const words = keywordWords(keyword)

    if (words.length < 2) {
        return []
    }

    // Kata dua huruf ("gp") ikut dihitung sebagai kata isi walau terlalu pendek untuk dicari.
    const contentWords = [
        ...new Set(words.filter((word) => word.length >= 2 && !DESCRIPTIVE_WORDS.has(word))),
    ]

    if (contentWords.length > PARTIAL_MAX_WORDS) {
        return []
    }

    return contentWords.filter((word) => word.length >= FUZZY_MIN_WORD_LENGTH)
}

function fuzzyWords(keyword: string): string[] {
    const meaningful = meaningfulWords(keyword)

    if (meaningful.length > 0) {
        return meaningful
    }

    const words = keywordWords(keyword)

    return words.length > 0 ? words : [keyword]
}

/**
 * Kata kunci tanpa spasi dan tanda baca, dalam huruf kecil: "to to", "TO-TO", dan "toto" sama-sama
 * menjadi "toto". Null bila terlalu pendek untuk dicari di dalam kata.
 */
export function compactKeyword(keyword: string): string | null {
    const compact = compactText(keyword)

    return compact.length >= COMPACT_MIN_LENGTH ? compact : null
}

/**
 * Kata yang hanya berarti "sebuah situs" atau "cara membukanya". Pengunjung mengetik "situs toto"
 * untuk mencari situs toto, tetapi bila kata ini ikut wajib cocok, hanya situs yang kebetulan menulis
 * "situs" di judulnya yang muncul (mis. semua cermin LINETOGEL), sementara DANATOTO tertinggal.
 */
const GENERIC_WORDS = [
    'situs',
    'website',
    'web',
    'laman',
    'link',
    'url',
    'alamat',
    'alternatif',
    'login',
    'daftar',
    'resmi',
    'official',
]
// Tanda baca yang menempel ikut dibuang: sisa "-" dari "situs-toto" dibaca websearch_to_tsquery sebagai
// "kecuali toto", sehingga hampir semua situs justru tampil.
const GENERIC_WORD_PATTERN = new RegExp(
    `[^\\p{L}\\p{N}\\s]*(?<![\\p{L}\\p{N}])(?:${GENERIC_WORDS.join('|')})(?![\\p{L}\\p{N}])[^\\p{L}\\p{N}\\s]*`,
    'giu'
)
// "or" di awal atau akhir bukan lagi operator ATAU dan akan jadi kata wajib ("situs or toto").
const DANGLING_OR_PATTERN = /^(?:or\s+)+|(?:\s+or)+$/gi

/**
 * Kata kunci tanpa kata umum: "situs toto" dan "situs-toto" menjadi "toto". Bila isinya hanya kata
 * umum (mis. "situs" atau "link alternatif"), kata kunci dipakai apa adanya agar tetap ada yang dicari.
 */
export function withoutGenericWords(keyword: string): string {
    const stripped = keyword
        .replace(GENERIC_WORD_PATTERN, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(DANGLING_OR_PATTERN, '')

    return /[\p{L}\p{N}]/u.test(stripped) ? stripped : keyword
}

// Pasangan SQL untuk compactKeyword, agar "DANA TOTO" dan "danatoto.com" bisa dicocokkan dengan LIKE.
function compactColumn(column: string): string {
    return `regexp_replace(lower(${column}), '[^[:alnum:]]+', '', 'g')`
}

// Seperti compactColumn, tetapi spasi dipertahankan sehingga kata yang terpisah tidak menyatu.
function wordColumn(column: string): string {
    return `regexp_replace(lower(${column}), '[^[:alnum:][:space:]]+', '', 'g')`
}

/**
 * Pola regex untuk wordColumn: kata kunci di dalam satu kata ("toto" di DANATOTO), atau kata-kata utuh
 * yang ditulis tanpa spasi ("situstoto" di "Situs Toto"): mulai di awal kata dan berakhir di ujung kata.
 * Potongan kata di kedua sisi spasi tidak dihitung: "Terpercaya Menuju" bukan "ayam" dan
 * "Togel Online" bukan "togelon", walau tanpa spasi memuatnya.
 */
export function containedWordPattern(compact: string): string {
    return `${compact}|(^|[[:space:]])${[...compact].join('[[:space:]]*')}([[:space:]]|$)`
}

export default class SearchService {
    private readonly corrector = new SpellingCorrector()

    /**
     * Mencari domain yang cocok. Bila seed diisi (dikirim per pengunjung), urutan hasil diacak
     * secara tetap untuk seed itu, sehingga link yang sama tidak selalu di atas tetapi pindah halaman
     * tetap konsisten. Satu link bertanda promosi yang cocok dipilih acak untuk slot teratas dan
     * tidak diulang di daftar biasa.
     */
    async search(
        typedKeyword: string,
        page: number,
        perPage: number,
        seed: number | null = null,
        options: SearchOptions = {}
    ): Promise<SearchOutcome> {
        const keyword = withoutGenericWords(typedKeyword)
        // Kata umum bisa jadi bagian nama brand: "situs toto" juga harus menaruh SITUSTOTO paling atas.
        const typedCompact = compactKeyword(typedKeyword)
        const brand = typedCompact === compactKeyword(keyword) ? null : typedCompact
        let matches = this.fullTextQuery(keyword, [keyword], brand)
        const brandCondition = await this.brandCondition(keyword)

        if (brandCondition) {
            matches = matches.whereRaw(brandCondition.sql, brandCondition.bindings)
        }

        let effectiveKeyword = keyword
        let correctedQuery: string | null = null
        let isFuzzy = false
        let isPartial = false

        // Tanpa hasil persis: coba koreksi salah ketik dulu (seperti mesin pencari umum), lalu situs
        // dengan nama mirip, lalu situs yang memuat sebagian kata sebagai jalan terakhir.
        if (!(await this.hasAny(matches))) {
            const corrected =
                options.allowCorrection === false ? null : await this.corrector.correct(keyword)
            const correctedMatches = corrected ? this.fullTextQuery(corrected) : null

            if (corrected && correctedMatches && (await this.hasAny(correctedMatches))) {
                matches = correctedMatches
                effectiveKeyword = corrected
                correctedQuery = corrected
            } else {
                const { matches: fuzzyMatches } = await this.fuzzyQuery(keyword)
                const related = (await this.hasAny(fuzzyMatches))
                    ? null
                    : this.relatedQuery(keyword)

                if (related && (await this.hasAny(related.matches))) {
                    matches = related.matches
                    effectiveKeyword = related.keyword
                    isPartial = true
                } else {
                    matches = fuzzyMatches
                    isFuzzy = true
                }
            }
        }

        const promoted = await this.pickPromoted(matches.clone(), seed)

        const listing = this.applyOrder(matches, seed).preload('tags')

        if (promoted) {
            listing.whereNot('domains.id', promoted.id)
        }

        const paginator = await listing.paginate(page, perPage)
        const pageDomains = paginator.all()
        const hits = await this.attachHighlights(
            promoted ? [...pageDomains, promoted] : pageDomains,
            effectiveKeyword
        )

        return {
            hits: promoted ? hits.slice(0, -1) : hits,
            promoted: promoted ? hits[hits.length - 1] : null,
            isFuzzy,
            isPartial,
            correctedQuery,
            pagination: {
                page: paginator.currentPage,
                per_page: paginator.perPage,
                total: Number(paginator.total),
                last_page: paginator.lastPage,
            },
        }
    }

    /**
     * Brand yang diketik lengkap sebagai satu kata (mis. "situstoto"): bila ada situs yang namanya (judul atau
     * alamat) memuat brand itu, hanya situs itu yang ditampilkan. Situs yang cocok lewat tag, judul halaman,
     * atau frasa umum seperti "Situs Toto" (mis. ratusan cermin LINETOGEL) tidak ikut. Null bila tidak ada
     * situs bernama itu, sehingga pencarian tetap melebar seperti biasa.
     */
    private async brandCondition(keyword: string): Promise<RawCondition | null> {
        const compact = compactKeyword(keyword)

        if (
            keywordWords(keyword).length !== 1 ||
            compact === null ||
            compact.length < BRAND_MIN_LENGTH
        ) {
            return null
        }

        // "situstoto" = kata umum "situs" + "toto": di judul lain, "Situs Toto" hanya frasa umum, bukan brand
        // itu. Brand tanpa kata umum di depannya ("togelon") tetap cocok dengan tulisan berspasi ("Togel On").
        const isGenericPrefixed = GENERIC_WORDS.some(
            (word) => compact.startsWith(word) && compact.length > word.length
        )
        const condition: RawCondition = {
            sql: `(${NAME_MATCH} OR ${compactColumn('domains.host')} LIKE ? OR ${wordColumn('domains.title')} ~ ?)`,
            bindings: [
                keyword,
                `%${compact}%`,
                isGenericPrefixed ? compact : containedWordPattern(compact),
            ],
        }
        const probe = await this.baseQuery()
            .clearSelect()
            .select('domains.id')
            .whereRaw(condition.sql, condition.bindings)
            .limit(1)
            .pojo()

        return probe.length > 0 ? condition : null
    }

    /**
     * Situs hanya ikut bila kata kuncinya ada di nama situs (judul), alamat (host), tag, atau judul salah
     * satu halamannya. Deskripsi dan isi halaman cukup menambah skor, tidak bisa memasukkan situs sendirian:
     * menu link-in-bio ("... TELEGRAM YOUTUBE ...") dan halaman buku mimpi situs togel menyebut hampir
     * semua kata umum, sehingga ratusan situs tak terkait muncul dan menutupi hasil web untuk "youtube"
     * atau "kopi". Skor = kecocokan data situs + nilai tetap bila ada judul halaman yang cocok + kecocokan tag.
     *
     * Nama, alamat, dan tag juga dicocokkan tanpa spasi di dalam kata (lihat compactKeyword), sehingga
     * "toto" maupun "to to" menemukan DANATOTO dan linetoto.com. Kecocokan ini ditaruh di bawah kecocokan
     * kata utuh, karena "line" juga ada di dalam setiap "Online".
     */
    private fullTextQuery(
        keyword: string,
        containedTerms: string[] = [keyword],
        brand: string | null = null
    ): DomainQuery {
        // Spasi di judul tidak dibuang: "LINETOGEL - Situs Toto Online" bukan brand SITUSTOTO, sedangkan
        // "SITUS-TOTO" dan situs-toto.com tetap cocok.
        const brandMatch = brand
            ? `(${wordColumn('domains.title')} LIKE ? OR ${wordColumn('domains.host')} LIKE ?)`
            : 'false'
        const brandBindings = brand ? [`%${brand}%`, `%${brand}%`] : []
        const compacts = containedTerms.map(compactKeyword).filter((compact) => compact !== null)
        const wordPatterns = compacts.map(containedWordPattern)
        // Alamat situs tidak punya spasi, jadi cukup dicari di dalam teksnya ("linetoto.com").
        const domainContains =
            compacts.length === 0
                ? 'false'
                : `(${compacts
                      .map(
                          () =>
                              `${wordColumn('domains.title')} ~ ? OR ${compactColumn('domains.host')} LIKE ?`
                      )
                      .join(' OR ')})`
        const domainContainsBindings = compacts.flatMap((compact, index) => [
            wordPatterns[index],
            `%${compact}%`,
        ])
        const tagContains =
            compacts.length === 0
                ? 'false'
                : `(${compacts.map(() => `${wordColumn('tags.name')} ~ ?`).join(' OR ')})`
        const nameMatch = NAME_MATCH

        return this.baseQuery()
            .joinRaw(
                'LEFT JOIN (' +
                    // title_vector berindeks GIN; ts_filter(search_vector, '{a}') tidak bisa memakai indeks
                    // dan membuat setiap pencarian memindai seluruh isi halaman.
                    'SELECT pages.domain_id FROM pages' +
                    ` WHERE pages.title_vector @@ ${TS_QUERY}` +
                    ' GROUP BY pages.domain_id' +
                    ') AS page_hits ON page_hits.domain_id = domains.id',
                [keyword]
            )
            .joinRaw(
                'LEFT JOIN (' +
                    'SELECT domain_tag.domain_id,' +
                    ` count(*) FILTER (WHERE to_tsvector('simple', tags.name) @@ ${TS_QUERY}) AS tag_matches` +
                    ' FROM domain_tag INNER JOIN tags ON tags.id = domain_tag.tag_id' +
                    ` WHERE to_tsvector('simple', tags.name) @@ ${TS_QUERY} OR ${tagContains}` +
                    ' GROUP BY domain_tag.domain_id' +
                    ') AS tag_hits ON tag_hits.domain_id = domains.id',
                [keyword, keyword, ...wordPatterns]
            )
            .where((query) => {
                query
                    .whereRaw(nameMatch, [keyword])
                    .orWhereRaw(domainContains, domainContainsBindings)
                    .orWhereRaw(brandMatch, brandBindings)
                    .orWhereNotNull('page_hits.domain_id')
                    .orWhereNotNull('tag_hits.domain_id')
            })
            .select(
                db.raw(
                    `ts_rank(domains.search_vector, ${TS_QUERY})` +
                        ` + CASE WHEN page_hits.domain_id IS NULL THEN 0 ELSE ${PAGE_TITLE_SCORE} END` +
                        ' + coalesce(tag_hits.tag_matches, 0) * 0.3 AS score,' +
                        // 0 = nama atau alamat memuat seluruh ketikan termasuk kata umum (brand);
                        // 1 = kata di nama, alamat, atau tag cocok; 2 = cocok di dalam kata saja;
                        // 3 = hanya judul salah satu halamannya.
                        ` CASE WHEN ${brandMatch} THEN 0` +
                        ` WHEN ${nameMatch} OR tag_hits.tag_matches > 0 THEN 1` +
                        ` WHEN ${domainContains} OR tag_hits.domain_id IS NOT NULL THEN 2` +
                        ' ELSE 3 END AS match_tier',
                    [keyword, ...brandBindings, keyword, ...domainContainsBindings]
                )
            )
    }

    /**
     * Situs yang memuat salah satu kata, mis. "mawar toto" menampilkan situs toto bila tidak ada situs
     * "mawar toto". Kata harus ada di alamat situs atau tag-nya, bukan sekadar di judul atau deskripsi:
     * "hiburan anak anak" tidak boleh menampilkan situs togel yang judul artikelnya memuat "Hiburan".
     * Kata keterangan ("terbaik", "murah") dilewati, jadi "simcard terbaik" hanya mencari "simcard".
     */
    private relatedQuery(keyword: string): { matches: DomainQuery; keyword: string } | null {
        const words = partialSearchWords(keyword)

        if (words.length === 0) {
            return null
        }

        const hostContains = `${compactColumn('domains.host')} LIKE ?`
        const hostBindings = words.map((word) => `%${word}%`)
        const tagPatterns = words.map(containedWordPattern)
        const tagContains =
            'EXISTS (SELECT 1 FROM domain_tag INNER JOIN tags ON tags.id = domain_tag.tag_id' +
            ' WHERE domain_tag.domain_id = domains.id' +
            ` AND (${words.map(() => `${wordColumn('tags.name')} ~ ?`).join(' OR ')}))`
        // Skor = jumlah kata yang ada di alamat situs: "mawar toto" menaruh situs yang memuat keduanya di atas.
        const matchedWords = words
            .map(() => `(CASE WHEN ${hostContains} THEN 1 ELSE 0 END)`)
            .join(' + ')

        // websearch_to_tsquery membaca "or" sebagai ATAU, sehingga sorotan juga menandai setiap kata.
        const anyWord = words.join(' or ')
        const matches = this.baseQuery()
            .where((query) => {
                query
                    .whereRaw(`(${words.map(() => hostContains).join(' OR ')})`, hostBindings)
                    .orWhereRaw(tagContains, tagPatterns)
            })
            .select(db.raw(`${matchedWords} AS score, 1 AS match_tier`, hostBindings))

        return { matches, keyword: anyWord }
    }

    /**
     * Dipakai bila pencarian persis tidak menemukan apa pun, misalnya karena salah ketik. Setiap kata
     * kunci harus salah ketik dari salah satu kata di judul atau alamat situs; skor adalah rata-rata
     * kemiripan semua kata. Hanya FUZZY_MAX_RESULTS situs termirip yang diambil.
     * Dibungkus objek: query Lucid bisa di-await, jadi mengembalikannya langsung dari fungsi async akan
     * menjalankannya.
     */
    private async fuzzyQuery(keyword: string): Promise<{ matches: DomainQuery }> {
        const words = fuzzyWords(keyword)
        const wordSimilarity =
            'greatest(word_similarity(?, domains.title), word_similarity(?, domains.host))'
        const score = `(${words.map(() => wordSimilarity).join(' + ')}) / ${words.length}`
        const scoreBindings = words.flatMap((word) => [word, word])

        // Trigram menyaring calon dengan cepat lewat indeks; batas salah ketik memastikan calon itu memang
        // salah ketik, bukan kata lain yang kebetulan mirip ("udang" bukan "udara").
        const candidates = this.baseQuery()
            .clearSelect()
            .select('domains.id', 'domains.title', 'domains.host')

        for (const word of words) {
            candidates.whereRaw(`${wordSimilarity} > ?`, [word, word, FUZZY_THRESHOLD])
        }

        const rows = await candidates
            .orderByRaw(`${score} DESC`, scoreBindings)
            .orderBy('domains.id', 'asc')
            .limit(FUZZY_CANDIDATES)
        const closestIds = rows
            .filter((domain) => {
                const candidateWords = textWords(`${domain.title} ${domain.host}`)

                return words.every((word) => isTypoOf(word, candidateWords))
            })
            .slice(0, FUZZY_MAX_RESULTS)
            .map((domain) => domain.id)

        return {
            matches: this.baseQuery()
                .whereIn('domains.id', closestIds)
                .select(db.raw(`${score} AS score, 0 AS match_tier`, scoreBindings)),
        }
    }

    /**
     * Situs yang data dirinya cocok selalu di atas situs yang cocok hanya lewat isi halamannya.
     * Tanpa seed (mis. pemanggil API langsung) hasil lalu diurutkan menurut kecocokan.
     */
    private applyOrder(matches: DomainQuery, seed: number | null): DomainQuery {
        const tiered = matches.orderBy('match_tier', 'asc')

        if (seed === null) {
            return tiered.orderBy('score', 'desc').orderBy('domains.id', 'asc')
        }

        return tiered
            .orderByRaw('md5(domains.id::text || ?)', [String(seed)])
            .orderBy('domains.id', 'asc')
    }

    // Garam "promo" membuat pilihan promosi tidak sekadar mengikuti urutan acak daftar biasa.
    private async pickPromoted(matches: DomainQuery, seed: number | null): Promise<Domain | null> {
        const promotedMatches = matches.where('domains.is_promoted', true).preload('tags')

        if (seed === null) {
            return promotedMatches.orderByRaw('random()').first()
        }

        return promotedMatches
            .orderByRaw("md5('promo' || domains.id::text || ?)", [String(seed)])
            .first()
    }

    private async hasAny(matches: DomainQuery): Promise<boolean> {
        const probe = await matches.clone().clearSelect().select('domains.id').limit(1).pojo()

        return probe.length > 0
    }

    private baseQuery(): DomainQuery {
        return Domain.query()
            .withScopes((scopes) => scopes.searchable())
            .select('domains.*')
    }

    /**
     * Menambahkan judul/deskripsi bersorot dan maksimal 3 halaman terkait untuk setiap domain di halaman ini.
     */
    private async attachHighlights(domains: Domain[], keyword: string): Promise<SearchHit[]> {
        if (domains.length === 0) {
            return []
        }

        const domainIds = domains.map((domain) => domain.id)
        const fullTextOptions = `${HEADLINE_OPTIONS}, HighlightAll=true`
        const displayTexts = await this.displayTexts(domains)

        // Sorotan dibuat dari teks yang benar-benar ditampilkan (asli atau variasi mirror).
        // Deskripsi dikirim utuh (dipotong rapi di tampilan), karena potongan ts_headline
        // bisa mulai di tengah kalimat.
        const headlineResult = await db.rawQuery<{ rows: HeadlineRow[] }>(
            `SELECT id,` +
                ` ts_headline('simple', title, ${TS_QUERY}, ?) AS title_highlight,` +
                ` ts_headline('simple', description, ${TS_QUERY}, ?) AS description_highlight` +
                ` FROM (VALUES ${displayTexts.map(() => '(?::bigint, ?::text, ?::text)').join(', ')})` +
                ' AS texts (id, title, description)',
            [
                keyword,
                fullTextOptions,
                keyword,
                fullTextOptions,
                ...displayTexts.flatMap((text) => [text.id, text.title, text.description]),
            ]
        )
        const headlineRows = headlineResult.rows
        // Driver pg mengembalikan kolom bigint sebagai string, jadi kunci peta diseragamkan ke number.
        const headlines = new Map(headlineRows.map((row) => [Number(row.id), row]))

        // Halaman utama sudah diwakili kartu domain itu sendiri, jadi tidak diulang sebagai halaman terkait.
        const rankedPages = db
            .from('pages')
            .join('domains', 'domains.id', 'pages.domain_id')
            .whereIn('pages.domain_id', domainIds)
            .whereRaw("pages.url NOT IN (domains.url, domains.url || '/')")
            .whereRaw(`pages.search_vector @@ ${TS_QUERY}`, [keyword])
            .select(
                'pages.domain_id',
                'pages.url',
                'pages.title',
                db.raw(
                    "coalesce(pages.content, pages.description, '') AS body," +
                        ` row_number() OVER (PARTITION BY pages.domain_id ORDER BY ts_rank(pages.search_vector, ${TS_QUERY}) DESC) AS position`,
                    [keyword]
                )
            )

        // ts_headline mahal (membaca isi halaman), jadi dihitung di luar: hanya untuk halaman yang lolos
        // batas posisi, bukan untuk semua halaman yang cocok.
        const relatedPageRows: RelatedPageRow[] = await db
            .query()
            .from(rankedPages.as('ranked_pages'))
            .where('position', '<=', RELATED_PAGE_CANDIDATES)
            .orderBy('position')
            .select(
                'domain_id',
                'url',
                'title',
                db.raw(`ts_headline('simple', body, ${TS_QUERY}, ?) AS snippet`, [
                    keyword,
                    `${HEADLINE_OPTIONS}, MaxWords=30, MinWords=12, MaxFragments=1`,
                ])
            )

        const relatedPages = new Map<number, RelatedPage[]>()

        for (const row of relatedPageRows) {
            const domainId = Number(row.domain_id)
            relatedPages.set(domainId, [
                ...(relatedPages.get(domainId) ?? []),
                { url: row.url, title: row.title, snippet: row.snippet },
            ])
        }

        const distinctPages = distinctRelatedPages(
            domains.map((domain) => relatedPages.get(Number(domain.id)) ?? []),
            MAX_RELATED_PAGES
        )

        return domains.map((domain, index) => {
            const headline = headlines.get(Number(domain.id))

            return {
                domain,
                titleHighlight: headline?.title_highlight ?? displayTexts[index].title,
                descriptionHighlight:
                    headline?.description_highlight ?? displayTexts[index].description,
                relatedPages: distinctPages[index],
            }
        })
    }

    /**
     * Judul & deskripsi yang ditampilkan. Situs yang judul (atau deskripsinya) sama persis dengan
     * situs aktif lain yang lebih dulu terdaftar mendapat variasi berurutan (lihat resultTextVariants),
     * supaya situs mirror tidak tampil berulang dengan teks yang sama. Data di database tidak diubah.
     */
    private async displayTexts(domains: Domain[]): Promise<DisplayText[]> {
        const normalize = (text: string) => text.trim().toLowerCase()
        const titles = [...new Set(domains.map((domain) => normalize(domain.title)))]
        const descriptions = [
            ...new Set(domains.map((domain) => normalize(domain.description ?? ''))),
        ].filter((description) => description.length > 0)
        const placeholders = (values: string[]) => values.map(() => '?').join(', ')

        // Setiap situs dengan judul/deskripsi yang sama pasti ikut terambil oleh filter ini,
        // jadi urutan di dalam kelompoknya (row_number) lengkap.
        const sameTextDomains = Domain.query()
            .withScopes((scopes) => scopes.searchable())
            .where((query) => {
                query.whereRaw(`lower(btrim(domains.title)) IN (${placeholders(titles)})`, titles)

                if (descriptions.length > 0) {
                    query.orWhereRaw(
                        `lower(btrim(domains.description)) IN (${placeholders(descriptions)})`,
                        descriptions
                    )
                }
            })
            .select(
                'domains.id',
                db.raw(
                    'row_number() OVER (PARTITION BY lower(btrim(domains.title)) ORDER BY domains.id) - 1 AS title_rank'
                ),
                db.raw(
                    'row_number() OVER (PARTITION BY lower(btrim(domains.description)) ORDER BY domains.id) - 1 AS description_rank'
                )
            )

        const rankRows: DuplicateRankRow[] = await db
            .query()
            .from(sameTextDomains.as('same_text_domains'))
            .whereIn(
                'id',
                domains.map((domain) => domain.id)
            )
            .select('id', 'title_rank', 'description_rank')
        const ranks = new Map(rankRows.map((row) => [Number(row.id), row]))

        return domains.map((domain) => {
            const rank = ranks.get(Number(domain.id))
            const tagNames = domain.tags.map((tag) => tag.name)
            const source = {
                url: domain.url,
                title: domain.title,
                description: domain.description ?? '',
                tags: tagNames,
            }
            const titleRank = Number(rank?.title_rank ?? 0)
            const descriptionRank = Number(rank?.description_rank ?? 0)

            return {
                id: Number(domain.id),
                // Teks yang ditulis pemilik sendiri selalu tampil apa adanya.
                title:
                    titleRank > 0 && domain.titleEditedAt === null
                        ? variantTitle(source, titleRank)
                        : domain.title,
                description:
                    descriptionRank > 0 &&
                    domain.descriptionEditedAt === null &&
                    source.description.trim().length > 0
                        ? variantDescription(source, descriptionRank)
                        : domain.description,
            }
        })
    }
}

import vine from '@vinejs/vine'
import Domain, { NAWALA_STATUSES } from '#models/domain'
import Site from '#models/Site'
import User from '#models/user'
import {
    MAX_DESCRIPTION_LENGTH,
    MAX_TITLE_LENGTH,
    MAX_TAG_LENGTH,
    MAX_TAGS,
    TAG_PATTERN,
} from '#services/SiteMetadataFetcher'
import { addressOf } from '#support/siteAddress'
import { localizedMessages } from '#validators/localizedMessages'

export const DOMAIN_OWNER_SCOPES = ['all', 'mine'] as const

export type DomainOwnerScope = (typeof DOMAIN_OWNER_SCOPES)[number]

// ownerId: pemilik link setelah disimpan; domainId: domain yang sedang diubah (null saat menambah).
// siteMemberId: situs yang dipilih wajib dibagikan ke pengguna ini; null bila boleh situs mana pun
// (superadmin dengan izin domains.manage_all).
type LinkRuleMeta = { ownerId: number; domainId: number | null; siteMemberId: number | null }

/**
 * Pemilik boleh menulis alamat polos seperti "psms.com"; skema https dipakai sebagai bawaan.
 */
export function prepareSiteUrl(input: unknown): string {
    const url = String(input ?? '').trim()

    return url !== '' && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? `https://${url}` : url
}

// Satu domain boleh punya beberapa link (path berbeda), tapi link yang sama hanya boleh terdaftar sekali.
const linkNotYetRegistered = vine.createRule(
    async (value, _options, field) => {
        const { ownerId, domainId } = field.meta as LinkRuleMeta
        // Sama dengan ekspresi indeks unik domains_address_unique: link tanpa skema.
        const existingDomain = await Domain.query()
            .withScopes((scopes) => scopes.active())
            .whereRaw("split_part(url, '://', 2) = ?", [addressOf(String(value))])
            .if(domainId !== null, (query) => query.whereNot('id', domainId as number))
            .first()

        if (existingDomain === null) {
            return
        }

        field.report(
            existingDomain.userId === ownerId
                ? 'Link ini sudah ada di daftar Anda.'
                : 'Link ini sudah didaftarkan oleh akun lain.',
            'linkNotYetRegistered',
            field
        )
    },
    { isAsync: true }
)

const activeOwner = vine.createRule(
    async (value, _options, field) => {
        const owner = await User.query()
            .where('id', Number(value))
            .whereNotNull('activated_at')
            .first()

        if (owner === null) {
            field.report('Pemilik tidak ditemukan atau belum aktif.', 'activeOwner', field)
        }
    },
    { isAsync: true }
)

// Situs harus aktif, dan untuk member harus situs yang dibagikan kepadanya.
const usableSite = vine.createRule(
    async (value, _options, field) => {
        const { siteMemberId } = field.meta as Pick<LinkRuleMeta, 'siteMemberId'>
        const site = await Site.query()
            .withScopes((scopes) => scopes.active())
            .where('id', Number(value))
            .if(siteMemberId !== null, (query) =>
                query.whereHas('members', (members) =>
                    members.where('users.id', siteMemberId as number)
                )
            )
            .first()

        if (site === null) {
            field.report(
                'Situs tidak ditemukan atau tidak dibagikan kepada Anda.',
                'usableSite',
                field
            )
        }
    },
    { isAsync: true }
)

const siteUrl = () =>
    vine
        .string()
        .maxLength(255)
        .url({ protocols: ['http', 'https'], require_protocol: true })
        .use(linkNotYetRegistered())

const DOMAIN_FIELD_NAMES = { url: 'link situs', user_id: 'pemilik', site_id: 'situs' }

export const domainIndexValidator = vine.create({
    q: vine.string().trim().maxLength(100).optional(),
    owner: vine.enum(DOMAIN_OWNER_SCOPES).optional(),
    user_id: vine.number().withoutDecimals().min(1).optional(),
    site_id: vine.number().withoutDecimals().min(1).optional(),
    nawala_status: vine.enum(NAWALA_STATUSES).optional(),
})

domainIndexValidator.messagesProvider = localizedMessages({
    q: 'kata pencarian',
    owner: 'cakupan pemilik',
    user_id: 'pemilik',
    site_id: 'situs',
    nawala_status: 'status Nawala',
})

export const storeDomainValidator = vine.withMetaData<LinkRuleMeta>().create({
    // Hanya untuk pengguna dengan izin domains.manage_all; diperiksa di controller sebelum validasi.
    user_id: vine.number().withoutDecimals().min(1).use(activeOwner()).optional(),
    // Wajib bagi member (diperiksa di controller); superadmin boleh menambah link tanpa situs.
    site_id: vine.number().withoutDecimals().min(1).use(usableSite()).optional(),
    url: siteUrl(),
})

storeDomainValidator.messagesProvider = localizedMessages(DOMAIN_FIELD_NAMES)

/**
 * Memindahkan link ke situs lain (atau melepasnya dengan null); hanya superadmin.
 */
export const domainSiteValidator = vine.withMetaData<Pick<LinkRuleMeta, 'siteMemberId'>>().create({
    site_id: vine.number().withoutDecimals().min(1).use(usableSite()).nullable(),
})

domainSiteValidator.messagesProvider = localizedMessages({ site_id: 'situs' })

export const updateDomainValidator = vine.withMetaData<LinkRuleMeta>().create({
    url: siteUrl(),
})

updateDomainValidator.messagesProvider = localizedMessages(DOMAIN_FIELD_NAMES)

/**
 * Judul, deskripsi, dan tag isian pemilik. Judul wajib diisi; deskripsi boleh dikosongkan; tag
 * dibatasi sama seperti tag otomatis dari situs agar daftar tag tetap rapi.
 */
export const domainDetailsValidator = vine.create({
    title: vine.string().trim().minLength(1).maxLength(MAX_TITLE_LENGTH),
    description: vine.string().trim().maxLength(MAX_DESCRIPTION_LENGTH),
    tags: vine
        .array(vine.string().trim().minLength(1).maxLength(MAX_TAG_LENGTH).regex(TAG_PATTERN))
        .maxLength(MAX_TAGS),
})

domainDetailsValidator.messagesProvider = localizedMessages(
    { title: 'judul', description: 'deskripsi', tags: 'tag' },
    {
        'tags.*.regex': 'Tag hanya boleh berisi huruf, angka, spasi, dan tanda hubung.',
        'tags.*.maxLength': `Setiap tag paling banyak ${MAX_TAG_LENGTH} karakter.`,
        'tags.*.minLength': 'Tag tidak boleh kosong.',
        'tags.array.maxLength': `Paling banyak ${MAX_TAGS} tag.`,
    }
)

export const domainPromotionValidator = vine.create({
    is_promoted: vine.boolean(),
})

domainPromotionValidator.messagesProvider = localizedMessages({ is_promoted: 'status promosi' })

export const domainOwnerIndexValidator = vine.create({
    q: vine.string().trim().maxLength(100).optional(),
})

domainOwnerIndexValidator.messagesProvider = localizedMessages({ q: 'kata pencarian' })

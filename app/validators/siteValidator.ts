import vine from '@vinejs/vine'
import Site from '#models/Site'
import User from '#models/user'
import { localizedMessages } from '#validators/localizedMessages'

export const MAX_SITE_NAME_LENGTH = 100
// Satu situs dikelola sekelompok kecil member; batas ini mencegah kiriman yang tidak wajar.
export const MAX_SITE_MEMBERS = 100

// siteId: situs yang sedang diubah (null saat membuat), agar namanya sendiri tidak dianggap bentrok.
type SiteRuleMeta = { siteId: number | null }

// Sama dengan indeks unik sites_name_unique: tanpa membedakan huruf besar/kecil, di antara situs aktif.
const nameNotYetUsed = vine.createRule(
    async (value, _options, field) => {
        const { siteId } = field.meta as SiteRuleMeta
        const existing = await Site.query()
            .withScopes((scopes) => scopes.active())
            .whereRaw('lower(name) = lower(?)', [String(value)])
            .if(siteId !== null, (query) => query.whereNot('id', siteId as number))
            .first()

        if (existing !== null) {
            field.report('Nama situs ini sudah dipakai.', 'nameNotYetUsed', field)
        }
    },
    { isAsync: true }
)

// Hanya akun aktif yang bisa diberi situs; akun yang menunggu aktivasi belum bisa masuk.
const activeMembers = vine.createRule(
    async (value, _options, field) => {
        const ids = [...new Set((value as number[]).map(Number))]

        if (ids.length === 0) {
            return
        }

        const activeCount = await User.query()
            .whereIn('id', ids)
            .whereNotNull('activated_at')
            .count('* as total')
            .firstOrFail()

        if (Number(activeCount.$extras.total) !== ids.length) {
            field.report(
                'Ada member yang tidak ditemukan atau belum aktif.',
                'activeMembers',
                field
            )
        }
    },
    { isAsync: true }
)

const SITE_FIELD_NAMES = { name: 'nama situs', user_ids: 'member' }

export const siteIndexValidator = vine.create({
    q: vine.string().trim().maxLength(100).optional(),
})

siteIndexValidator.messagesProvider = localizedMessages({ q: 'kata pencarian' })

export const saveSiteValidator = vine.withMetaData<SiteRuleMeta>().create({
    name: vine.string().trim().minLength(1).maxLength(MAX_SITE_NAME_LENGTH).use(nameNotYetUsed()),
    user_ids: vine
        .array(vine.number().withoutDecimals().min(1))
        .maxLength(MAX_SITE_MEMBERS)
        .use(activeMembers()),
})

saveSiteValidator.messagesProvider = localizedMessages(SITE_FIELD_NAMES, {
    'user_ids.array.maxLength': `Paling banyak ${MAX_SITE_MEMBERS} member per situs.`,
})

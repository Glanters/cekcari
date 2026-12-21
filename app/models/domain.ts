import { DateTime } from 'luxon'
import { BaseModel, belongsTo, column, hasMany, manyToMany, scope } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany, ManyToMany } from '@adonisjs/lucid/types/relations'
import User from '#models/user'
import Page from '#models/page'
import Site from '#models/Site'
import Tag from '#models/tag'

export const CRAWL_STATUSES = [
    'pending',
    'crawling',
    'done',
    'failed',
    'redirected',
    'bot_blocked',
] as const
export type CrawlStatus = (typeof CRAWL_STATUSES)[number]

export const NAWALA_STATUSES = ['safe', 'blocked'] as const
export type NawalaStatus = (typeof NAWALA_STATUSES)[number]

export const COMPLAINT_STATUSES = ['reported', 'clear'] as const
export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number]

export default class Domain extends BaseModel {
    @column({ isPrimary: true })
    declare id: number

    @column()
    declare userId: number

    // Situs (grup) tempat link ini berada; null untuk link lama yang masih dikelola pemiliknya saja.
    @column()
    declare siteId: number | null

    @column()
    declare url: string

    @column()
    declare host: string

    @column()
    declare title: string

    @column()
    declare description: string

    @column()
    // Alamat ikon di situs pemiliknya; ditampilkan langsung dari sana, tidak disalin ke server.
    declare logoUrl: string | null

    @column()
    declare isPromoted: boolean

    @column()
    declare crawlStatus: CrawlStatus

    @column()
    declare redirectedTo: string | null

    @column.dateTime()
    declare lastCrawledAt: DateTime | null

    // Hasil cek Nawala terakhir; null bila belum pernah dicek atau layanan cek belum dikonfigurasi.
    @column()
    declare nawalaStatus: NawalaStatus | null

    @column.dateTime()
    declare nawalaCheckedAt: DateTime | null

    // Hasil cek aduan di aduankonten.id, dari pengecekan otomatis atau superadmin; null bila belum pernah dicek.
    @column()
    declare complaintStatus: ComplaintStatus | null

    @column.dateTime()
    declare complaintCheckedAt: DateTime | null

    // Kosong bila hasilnya dari pengecekan otomatis, bukan dicatat superadmin.
    @column()
    declare complaintCheckedBy: number | null

    // Terisi bila pemilik mengubah judul/deskripsi/tag sendiri; crawl berkala lalu tidak menimpanya.
    @column.dateTime()
    declare titleEditedAt: DateTime | null

    @column.dateTime()
    declare descriptionEditedAt: DateTime | null

    @column.dateTime()
    declare tagsEditedAt: DateTime | null

    @column()
    declare createdBy: number | null

    @column()
    declare updatedBy: number | null

    @column.dateTime({ autoCreate: true })
    declare createdAt: DateTime

    @column.dateTime({ autoCreate: true, autoUpdate: true })
    declare updatedAt: DateTime

    // Penghapusan lunak: data domain tidak benar-benar hilang (standar perusahaan).
    @column.dateTime()
    declare deletedAt: DateTime | null

    @belongsTo(() => User)
    declare user: BelongsTo<typeof User>

    @belongsTo(() => User, { foreignKey: 'complaintCheckedBy' })
    declare complaintChecker: BelongsTo<typeof User>

    @belongsTo(() => Site)
    declare site: BelongsTo<typeof Site>

    @hasMany(() => Page)
    declare pages: HasMany<typeof Page>

    @manyToMany(() => Tag, { pivotTable: 'domain_tag', pivotTimestamps: true })
    declare tags: ManyToMany<typeof Tag>

    static active = scope((query) => {
        query.whereNull('domains.deleted_at')
    })

    // Yang tampil di pencarian publik: aktif dan tidak terdaftar di Nawala. Belum dicek (null) tetap tampil.
    static searchable = scope((query) => {
        query
            .whereNull('domains.deleted_at')
            .whereRaw("domains.nawala_status IS DISTINCT FROM 'blocked'")
    })
}

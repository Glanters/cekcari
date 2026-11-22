import { DateTime } from 'luxon'
import { BaseModel, column, hasMany, manyToMany, scope } from '@adonisjs/lucid/orm'
import type { HasMany, ManyToMany } from '@adonisjs/lucid/types/relations'
import Domain from '#models/domain'
import User from '#models/user'

/**
 * Grup link (mis. satu merek) yang dibagikan superadmin ke member. Member yang terdaftar di sini
 * boleh menambah dan mengelola semua link di dalamnya.
 */
export default class Site extends BaseModel {
    @column({ isPrimary: true })
    declare id: number

    @column()
    declare name: string

    @column()
    declare createdBy: number | null

    @column()
    declare updatedBy: number | null

    @column.dateTime({ autoCreate: true })
    declare createdAt: DateTime

    @column.dateTime({ autoCreate: true, autoUpdate: true })
    declare updatedAt: DateTime

    // Penghapusan lunak (standar perusahaan); link di dalamnya dilepas dari situs saat dihapus.
    @column.dateTime()
    declare deletedAt: DateTime | null

    @manyToMany(() => User, { pivotTable: 'site_user', pivotTimestamps: true })
    declare members: ManyToMany<typeof User>

    @hasMany(() => Domain)
    declare domains: HasMany<typeof Domain>

    static active = scope((query) => {
        query.whereNull('sites.deleted_at')
    })
}

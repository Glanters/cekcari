import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import Domain from '#models/domain'
import Site from '#models/Site'
import type User from '#models/user'

export type SiteInput = { name: string; memberIds: number[] }

/**
 * Situs (grup link) dan member yang dibagikan situs itu. Semua perubahan dalam satu transaksi
 * supaya nama dan daftar member tidak pernah tersimpan setengah.
 */
export default class SiteService {
    async create(actor: User, input: SiteInput): Promise<Site> {
        return db.transaction(async (trx) => {
            const site = await Site.create(
                { name: input.name, createdBy: actor.id, updatedBy: actor.id },
                { client: trx }
            )

            await site.related('members').sync(uniqueIds(input.memberIds), true, trx)

            return site
        })
    }

    async update(site: Site, editor: User, input: SiteInput): Promise<void> {
        await db.transaction(async (trx) => {
            site.useTransaction(trx)
            site.merge({ name: input.name, updatedBy: editor.id })
            await site.save()
            await site.related('members').sync(uniqueIds(input.memberIds), true, trx)
        })
    }

    /**
     * Situs dihapus lunak. Link di dalamnya tidak ikut terhapus: dilepas dari situs dan kembali
     * dikelola pemiliknya masing-masing, sehingga tidak ada link yang tidak bisa diurus siapa pun.
     */
    async delete(site: Site, editor: User): Promise<void> {
        await db.transaction(async (trx) => {
            await Domain.query({ client: trx }).where('site_id', site.id).update({
                site_id: null,
                updated_by: editor.id,
                updated_at: DateTime.now().toSQL(),
            })

            site.useTransaction(trx)
            site.merge({ updatedBy: editor.id, deletedAt: DateTime.now() })
            await site.save()
        })
    }
}

function uniqueIds(ids: number[]): number[] {
    return [...new Set(ids.map(Number))]
}

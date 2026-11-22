import { BaseSchema } from '@adonisjs/lucid/schema'

// Ditulis langsung (bukan diimpor dari kode aplikasi) agar isi migration tidak ikut berubah.
const PERMISSION = 'sites.manage'

/**
 * Membuat, mengubah, menghapus situs dan membagikannya ke member: hanya superadmin.
 */
export default class extends BaseSchema {
    async up() {
        this.defer(async (db) => {
            const now = new Date()
            const [permission] = await db
                .table('permissions')
                .insert({ name: PERMISSION, created_at: now, updated_at: now })
                .returning('id')
            const superadmin = await db.from('roles').where('name', 'superadmin').first()

            if (superadmin) {
                await db.table('permission_role').insert({
                    permission_id: permission.id,
                    role_id: superadmin.id,
                    created_at: now,
                    updated_at: now,
                })
            }
        })
    }

    async down() {
        this.defer(async (db) => {
            await db.from('permissions').where('name', PERMISSION).delete()
        })
    }
}

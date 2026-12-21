import { BaseSchema } from '@adonisjs/lucid/schema'

// Ditulis langsung (bukan diimpor dari kode aplikasi) agar isi migration tidak ikut berubah.
const PERMISSION = 'complaints.manage'

/**
 * Hasil cek aduan sebuah link di aduankonten.id, dari worker antrean atau dicatat superadmin di menu
 * Aduan; status blokir Nawala tetap di kolom nawala_status.
 */
export default class extends BaseSchema {
    protected tableName = 'domains'

    async up() {
        this.schema.alterTable(this.tableName, (table) => {
            // reported = sudah ada aduan, clear = tidak ada aduan; null = belum pernah dicek.
            table.string('complaint_status', 20).nullable().index()
            table.timestamp('complaint_checked_at').nullable()
            table
                .bigInteger('complaint_checked_by')
                .unsigned()
                .nullable()
                .index()
                .references('id')
                .inTable('users')
                .onDelete('SET NULL')
        })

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
        this.schema.alterTable(this.tableName, (table) => {
            table.dropColumn('complaint_status')
            table.dropColumn('complaint_checked_at')
            table.dropColumn('complaint_checked_by')
        })
    }
}

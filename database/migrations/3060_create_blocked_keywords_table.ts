import { BaseSchema } from '@adonisjs/lucid/schema'

// Ditulis langsung (bukan diimpor dari kode aplikasi) agar isi migration tidak ikut berubah.
const PERMISSION = 'blocked_keywords.manage'

/**
 * Kata atau kalimat yang pencariannya hanya menampilkan situs carikan.id, tanpa hasil web OpenSERP.
 * Hanya superadmin yang boleh mengelolanya.
 */
export default class extends BaseSchema {
    protected tableName = 'blocked_keywords'

    async up() {
        this.schema.createTable(this.tableName, (table) => {
            table.bigIncrements('id')
            // Huruf kecil dengan spasi tunggal; pencocokan dengan kata kunci mengabaikan spasi dan tanda baca.
            table.string('phrase', 100).notNullable().unique()
            table
                .bigInteger('created_by')
                .unsigned()
                .nullable()
                .index()
                .references('id')
                .inTable('users')
                .onDelete('SET NULL')
            table
                .bigInteger('updated_by')
                .unsigned()
                .nullable()
                .index()
                .references('id')
                .inTable('users')
                .onDelete('SET NULL')
            table.timestamp('created_at').notNullable()
            table.timestamp('updated_at').notNullable()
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
        this.schema.dropTable(this.tableName)
    }
}

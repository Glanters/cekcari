import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Situs = grup link (mis. satu merek) yang dibagikan superadmin ke satu atau beberapa member.
 * Member hanya mengelola link di situs yang dibagikan kepadanya. Link lama tanpa situs tetap
 * dikelola pemiliknya sampai superadmin memasukkannya ke situs.
 */
export default class extends BaseSchema {
    async up() {
        this.schema.createTable('sites', (table) => {
            table.bigIncrements('id')
            table.string('name', 100).notNullable()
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
            table.timestamp('deleted_at').nullable()
        })

        // Nama situs unik tanpa membedakan huruf besar/kecil, hanya di antara situs yang belum dihapus.
        this.schema.raw(
            'CREATE UNIQUE INDEX sites_name_unique ON sites (lower(name)) WHERE deleted_at IS NULL'
        )

        this.schema.createTable('site_user', (table) => {
            table.bigIncrements('id')
            table
                .bigInteger('site_id')
                .unsigned()
                .notNullable()
                .index()
                .references('id')
                .inTable('sites')
                .onDelete('CASCADE')
            table
                .bigInteger('user_id')
                .unsigned()
                .notNullable()
                .index()
                .references('id')
                .inTable('users')
                .onDelete('CASCADE')
            table.timestamp('created_at').notNullable()
            table.timestamp('updated_at').notNullable()
            table.unique(['site_id', 'user_id'])
        })

        this.schema.alterTable('domains', (table) => {
            table
                .bigInteger('site_id')
                .unsigned()
                .nullable()
                .index()
                .references('id')
                .inTable('sites')
                .onDelete('SET NULL')
        })
    }

    async down() {
        this.schema.alterTable('domains', (table) => {
            table.dropColumn('site_id')
        })
        this.schema.dropTable('site_user')
        this.schema.dropTable('sites')
    }
}

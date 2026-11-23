import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
    protected tableName = 'domains'

    async up() {
        this.schema.alterTable(this.tableName, (table) => {
            // safe = tidak terdaftar di Nawala, blocked = terdaftar; null = belum pernah dicek.
            table.string('nawala_status', 20).nullable()
            table.timestamp('nawala_checked_at').nullable()
        })
    }

    async down() {
        this.schema.alterTable(this.tableName, (table) => {
            table.dropColumn('nawala_status')
            table.dropColumn('nawala_checked_at')
        })
    }
}

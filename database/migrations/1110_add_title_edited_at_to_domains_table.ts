import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
    protected tableName = 'domains'

    async up() {
        this.schema.alterTable(this.tableName, (table) => {
            // Terisi bila pemilik mengubah judul sendiri; crawl berkala lalu tidak menimpanya.
            table.timestamp('title_edited_at').nullable()
        })
    }

    async down() {
        this.schema.alterTable(this.tableName, (table) => {
            table.dropColumn('title_edited_at')
        })
    }
}

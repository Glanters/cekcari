import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Statistik kata kunci dan aplikasi untuk panel. Disimpan sebagai jumlah per hari, bukan log per
 * pencarian, sehingga tidak ada catatan siapa mencari apa.
 */
export default class extends BaseSchema {
    async up() {
        // Satu baris per kata kunci per hari (kata kunci dirapikan: huruf kecil, spasi tunggal).
        this.schema.createTable('search_keyword_stats', (table) => {
            table.bigIncrements('id')
            table.string('keyword', 100).notNullable()
            table.date('searched_on').notNullable().index()
            table.integer('searches').notNullable().defaultTo(0)
            // Pencarian yang tidak menemukan situs carikan.id (hanya nama mirip atau kosong).
            table.integer('unmatched_searches').notNullable().defaultTo(0)
            table.timestamp('created_at').notNullable()
            table.timestamp('updated_at').notNullable()
            table.unique(['keyword', 'searched_on'])
        })

        // event: apk_download (tanpa pengunjung, visitor_key kosong), app_install, app_open.
        // Pemasangan dan pembukaan aplikasi dicatat per pengunjung per hari, sama seperti site_visits.
        this.schema.createTable('app_events', (table) => {
            table.bigIncrements('id')
            table.string('event', 30).notNullable()
            table.string('visitor_key', 64).notNullable().defaultTo('')
            table.date('occurred_on').notNullable()
            table.integer('occurrences').notNullable().defaultTo(1)
            table.timestamp('created_at').notNullable()
            table.timestamp('updated_at').notNullable()
            table.unique(['event', 'visitor_key', 'occurred_on'])
            table.index(['event', 'occurred_on'])
        })
    }

    async down() {
        this.schema.dropTable('app_events')
        this.schema.dropTable('search_keyword_stats')
    }
}

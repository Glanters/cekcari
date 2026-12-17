import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
    protected tableName = 'pages'

    async up() {
        // Pencarian mencocokkan situs lewat judul halamannya. Dulu memakai ts_filter(search_vector, '{a}'),
        // yang membungkus kolom sehingga indeks GIN search_vector tidak terpakai dan setiap pencarian
        // memindai seluruh tabel (isi halaman ikut dibaca). Vektor judul sendiri bisa memakai indeks.
        this.schema.raw(`
            ALTER TABLE pages ADD COLUMN title_vector tsvector GENERATED ALWAYS AS (
                to_tsvector('simple', coalesce(title, ''))
            ) STORED
        `)
        this.schema.raw('CREATE INDEX pages_title_vector_index ON pages USING GIN (title_vector)')
    }

    async down() {
        this.schema.raw('DROP INDEX IF EXISTS pages_title_vector_index')
        this.schema.alterTable(this.tableName, (table) => {
            table.dropColumn('title_vector')
        })
    }
}

// Nama situs yang lebih pendek (mis. "ID") terlalu mudah cocok dengan awal judul link lain.
const MIN_MATCHED_SITE_NAME_LENGTH = 3

/**
 * Situs untuk link yang belum dimasukkan ke situs mana pun: situs milik pemilik link yang namanya menjadi
 * awal judul link sebagai kata utuh (mis. link "DINGDONGTOGEL - Login" milik member situs DINGDONGTOGEL).
 * Nama terpanjang menang. Dipakai statistik dan direktori agar keduanya mengelompokkan merek dengan sama.
 *
 * Syarat pemakaian: tabel domains beralias d dan situs resmi link (sites, LEFT JOIN) beralias s.
 * Hasilnya tersedia sebagai named_site.id dan named_site.name (null bila tidak ada yang cocok).
 */
export const NAMED_SITE_LATERAL_SQL = `LEFT JOIN LATERAL (
    SELECT ns.id, ns.name
    FROM sites ns
    JOIN site_user nsu ON nsu.site_id = ns.id AND nsu.user_id = d.user_id
    WHERE s.id IS NULL
        AND ns.deleted_at IS NULL
        AND char_length(btrim(ns.name)) >= ${MIN_MATCHED_SITE_NAME_LENGTH}
        AND upper(left(d.title, char_length(btrim(ns.name)))) = upper(btrim(ns.name))
        AND substr(d.title, char_length(btrim(ns.name)) + 1, 1) !~ '[[:alnum:]]'
    ORDER BY char_length(btrim(ns.name)) DESC, ns.id ASC
    LIMIT 1
) named_site ON true`

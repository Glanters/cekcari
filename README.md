# carikan.id — Search Engine Domain

Mesin pencari situs dengan dua panel yang dilayani di **dua domain terpisah** (`SEARCH_DOMAIN` dan `PANEL_DOMAIN` di `.env`):

- **Pencarian publik** — domain pencarian (`/`, `/cari`). Pengunjung mencari situs; data diambil dari PostgreSQL (data situs + isi halaman hasil crawl), lengkap dengan saran pencarian, sorotan kata kunci, dan toleransi salah ketik. Tidak ada tautan atau API login di domain ini.
- **Panel pemilik domain** — domain panel (`/masuk`, `/dasbor/domain`). Pemilik masuk lewat **Account Center** lalu **hanya mengisi link situs**; judul, deskripsi, tag, dan logo diambil otomatis dari situs, dan crawler mengindeks halaman-halamannya.

Tiap domain punya bundel Vue sendiri (`resources/js/search.js` dan `resources/js/panel.js`) dan rute API sendiri; rute domain lain menjawab 404. Di lokal: pencarian di `http://localhost:3333`, panel di `http://panel.localhost:3333`.

Standar pengembangan: [03-standar-untuk-ai.md](03-standar-untuk-ai.md).

## Teknologi

AdonisJS 7 (Lucid, auth + session, Shield, Limiter, VineJS, Japa) · Vue 3 + Vue Router + Pinia + Reka UI + VeeValidate + TanStack Table + Lucide + Day.js · Tailwind CSS 4 · Vite · PostgreSQL 17 (full-text search + `pg_trgm`) · Redis (sesi, rate limit). Logo situs tidak disimpan di server: ditampilkan langsung dari domain pemiliknya.

## Menjalankan di lokal

Prasyarat: Node.js 24+, Docker.

1. Salin `.env.example` menjadi `.env`, isi `DB_PASSWORD` dan `REDIS_PASSWORD`, lalu buat kunci aplikasi:

    ```
    node ace generate:key
    ```

2. Nyalakan PostgreSQL dan Redis:

    ```
    docker compose up -d
    ```

3. Pasang dependensi dan siapkan database:

    ```
    npm install
    node ace migration:run
    ```

4. Jalankan aplikasi (dua proses):

    ```
    node ace serve --hmr
    node ace queue:work
    ```

    Worker antrean (PostgreSQL) menjalankan crawl, dan sekaligus menjadwalkan crawl ulang mingguan untuk domain yang datanya sudah lebih dari 7 hari.

## Alur pemilik domain

1. Masuk lewat Account Center (akun harus sudah diaktifkan superadmin) → di **Domain saya** tulis alamat situs, boleh polos (`psms.com`) atau lengkap (`https://psms.com`). Beberapa situs bisa ditempel sekaligus, satu per baris (maks. 20 per kali). Alamat polos dicoba lewat https, lalu http bila https tidak bisa dibuka.
2. Server membaca halaman utama situs: judul (`<title>`, cadangan: nama host), deskripsi (meta description, cadangan: cuplikan isi halaman), tag (meta keywords), dan logo (`apple-touch-icon`/`icon`, cadangan `/favicon.ico`). Situs yang tidak bisa dibuka ditolak dengan pesan di kolom link.
3. Domain langsung tampil di pencarian; crawl pertama masuk antrean (PostgreSQL, dalam transaksi yang sama). Crawler menelusuri maksimal `CRAWLER_MAX_PAGES` halaman pada host yang sama, mematuhi `robots.txt`, dan memperbarui judul/deskripsi/tag setiap kali berjalan (otomatis tiap minggu atau lewat tombol **Perbarui data sekarang**).
4. Satu domain boleh punya beberapa entri dengan path berbeda (mis. `dkwl.b-cdn.net/latoto-kl1` dan `/latoto-kl2`), tetapi link yang sama hanya bisa didaftarkan sekali (http/https, huruf besar, dan garis miring penutup dianggap sama). Bila link punya path, crawler hanya menelusuri halaman di bawah path itu. Tidak ada verifikasi kepemilikan.

## Situs: link dibagi per member

Superadmin mengelompokkan link ke dalam **situs** (mis. "Indrabet") lalu membagikan situs itu ke satu atau beberapa member.

- Member hanya melihat dan mengelola link di situs yang dibagikan kepadanya, dan wajib memilih salah satu situs itu saat menambah link (bila hanya punya satu situs, langsung terpilih). Semua member satu situs bisa mengelola semua link di dalamnya. Statistik klik member mengikuti aturan yang sama.
- Link lama yang belum masuk situs tetap dikelola pemiliknya. Superadmin memasukkannya ke situs dari halaman detail link (kartu **Situs** → *Pindahkan*).
- Menghapus situs tidak menghapus linknya: link dilepas dari situs dan kembali dikelola pemiliknya.

## Aduan (khusus superadmin)

Menu **Aduan** menampilkan semua link beserta rekapannya: ada aduan, tidak ada aduan, belum dicek, dan terblokir Nawala. Kartu rekapan sekaligus menjadi saringan tabel.

- **Status Nawala** terisi otomatis dari pengecekan berkala (lihat `NAWALA_API_URL`).
- **Status aduan otomatis** diisi worker antrean (`cekcari-queue`): satu domain per 15 detik ke aduankonten.id, yang belum pernah atau paling lama tidak dicek lebih dulu, dan tiap domain paling cepat diulang setelah 1 jam.
- **Bila pengecekan otomatis tertahan**, keadaannya tampil di atas tabel dan status link tidak berubah. Pengecek memperkenalkan diri apa adanya (`CekCariBot`) dan tidak mengakali pemeriksaan bot; bila ditolak, dicoba lagi 6 jam kemudian.
- **Status aduan manual:** tombol **Cek** menyalin alamat link dan membuka [aduankonten.id](https://www.aduankonten.id/) di tab baru, lalu superadmin menandai **Ada aduan** atau **Tidak ada**. Hasil otomatis yang lebih baru menggantikannya.
- **Membaca hasilnya:** pesan "Sudah ada yang melaporkan konten ini!" berarti ada aduan (situs itu tidak menampilkan jumlahnya). Formulir "Buat Laporan Konten" berarti belum ada; tutup tabnya dan jangan dikirim, karena mengirimnya berarti melaporkan link sendiri.
- **Notifikasi Telegram** dikirim lewat antrean saat link berubah menjadi ada aduan. Token bot dan ID chat diisi superadmin lewat tombol **Notifikasi Telegram** di menu Aduan; token disimpan terenkripsi dengan `APP_KEY` dan tidak pernah dikirim kembali ke browser. Bila `APP_KEY` berganti, token perlu diisi ulang.
- Mencatat hasil cek tidak mengubah `updated_at` link, sehingga tanggal "Diperbarui" di halaman publik dan `lastmod` sitemap tidak bergeser.
- Izinnya `complaints.manage` (peran superadmin); API: `GET /api/v1/domain-complaints`, `PUT /api/v1/domains/{id}/complaint`, `GET|PUT|DELETE /api/v1/telegram-settings`, dan `POST /api/v1/telegram-settings/test-messages`.

## Urutan hasil dan promosi

- **Rolling:** halaman pencarian mengirim `seed` acak milik pengunjung (disimpan di `sessionStorage`, berganti tiap 30 menit). Hasil diurutkan `md5(id || seed)`, jadi tiap pengunjung melihat urutan berbeda tetapi halaman 2, 3, dst. tetap konsisten. Tanpa `seed` (pemanggil API langsung) hasil diurutkan menurut kecocokan.
- **Situs mirror:** bila beberapa link punya judul atau deskripsi yang persis sama (mis. depobos90.com, depobos45.com, depobos19.com), link yang paling dulu terdaftar tampil dengan teks aslinya, sedangkan link berikutnya tampil dengan variasi otomatis yang memuat nama merek dan alamat link itu (mis. "DEPOBOS — Link Alternatif depobos45.com") ditambah satu kalimat dari deskripsi aslinya. Variasi hanya untuk tampilan hasil pencarian; data di database dan panel tidak berubah. Templatnya di `app/support/resultTextVariants.ts`. Judul atau deskripsi yang ditulis pemilik sendiri (panel → **Judul, deskripsi, dan tag**) selalu tampil apa adanya dan tidak ditimpa crawl.
- **Halaman terkait (sitelink):** halaman yang judul dan cuplikannya sudah tampil di hasil lain (mis. /register dan /referral yang sama di setiap situs mirror) tidak diulang; bila dua halaman di satu hasil berjudul sama, judulnya diganti nama dari alamatnya (mis. "Forgot Password"). Aturannya di `app/support/relatedPages.ts`.
- **Promosi:** pemilik menyalakan **Promosikan link ini** di halaman detail domain. Bila kata kunci cocok, satu link promosi dipilih acak (mengikuti seed) dan tampil di slot teratas berlabel **Promosi** pada halaman 1; link itu tidak diulang di daftar biasa.

## Riwayat pencarian dan statistik

- **Salah ketik**: bila kata kunci tidak menemukan apa pun, kata yang salah ketik dikoreksi ke kata yang benar-benar ada di carikan.id (judul, alamat, deskripsi situs yang masih terdaftar, dan tag) dan hasilnya langsung ditampilkan dengan keterangan "Menampilkan hasil untuk …" serta tautan "Cari … saja" (`persis=1`, tanpa koreksi). Bila koreksi pun tidak menemukan apa pun, ditampilkan situs dengan nama yang mirip: setiap kata kunci harus mirip dengan kata di judul atau alamat situs, dan hanya 30 situs termirip yang diambil.
- **Saran di kolom pencarian** hanya berisi riwayat pencarian pengunjung itu sendiri (maks. 10, disimpan di browsernya, bisa dihapus per entri). Tidak dikirim ke server, jadi pengunjung lain tidak pernah melihatnya.
- **Statistik** (menu Statistik di panel, rentang hari ini / 7 hari / 30 hari / semua, jam Indonesia):
  - Superadmin: jumlah pengunjung (per browser), kunjungan (halaman yang dibuka), klik ke situs, dan klik per situs semua member.
  - Member: klik ke situs miliknya saja.
- Pengunjung dikenali dari ID acak di browser; server hanya menyimpan hash-nya, tanpa IP atau data pribadi. Kunjungan dan klik dikirim lewat `sendBeacon` ke `POST /api/v1/visits` dan `POST /api/v1/domain-clicks` (domain pencarian, dibatasi laju per IP). Klik beruntun ke situs yang sama dalam 10 detik dihitung sekali. Bot mesin pencari umumnya tidak menjalankan JavaScript sehingga tidak ikut terhitung.

## SEO (carikan.id)

Yang sudah ditangani aplikasi:

- Judul, meta description, canonical, Open Graph, dan data terstruktur `WebSite`/`Organization` dirender di server (`resources/views/partials/head.edge`), jadi terbaca mesin pencari tanpa menjalankan JavaScript. Teks dasarnya di `config/cekcari.ts` (bagian `seo`).
- **Isi database dibuka untuk Google** lewat halaman yang dirender lengkap di server (`DirectoryPagesController`, `DirectoryService`, `resources/views/directory/`), tanpa JavaScript:
  - `/situs` — direktori semua situs, urut abjad, 100 per halaman (`?halaman=2`). Ditautkan dari beranda dan kaki setiap halaman direktori.
  - `/situs/{slug-situs}` — satu halaman per situs (grup link): semua alamatnya, deskripsi, topik, sampai 30 halaman hasil crawl, dan situs terkait. Data terstruktur `WebPage` + `BreadcrumbList`.
  - Link yang belum masuk situs ikut ke situs mereknya bila pemiliknya member situs itu dan judulnya diawali nama situs (aturan yang sama dengan peringkat klik di statistik, `app/support/namedSite.ts`).
  - `/situs/{host}` — link tanpa situs di alamat utama host (mis. `tokoku.com`); `/situs/{host}/{jalur}` — link di layanan bersama (mis. `linklist.bio/danatoto`), satu halaman per alamat dengan nama merek dari awal judulnya. Alamat yang link-nya ada di halaman lain dialihkan 301 ke sana; huruf besar dialihkan ke alamat baku.
  - `/topik` — semua topik (tag) beserta jumlah situsnya; `/topik/{slug-tag}` — situs per topik dengan topik terkait (tag yang sering dipasang bersama). Topik dengan kurang dari 2 situs tetap bisa dibuka tetapi `noindex`, agar tidak dianggap halaman tipis.
  - Kata kunci di setiap halaman situs: judul "{nama}: link, alamat, dan halaman situs", deskripsi meta ditambah topiknya, dan **Pencarian populer** — kata kunci pencarian carikan.id yang memuat nama merek (nama situs, merek dari judul link, atau nama host; dibandingkan tanpa spasi/tanda baca), minimal 2 kali dicari dalam 90 hari, paling banyak 10. Topik dan pencarian populer juga masuk `keywords` di data terstruktur.
  - Yang tampil sama dengan yang tampil di pencarian: link yang dihapus atau diblokir Nawala tidak punya halaman (404) dan tidak masuk sitemap.
  - Tautan keluar ke situs memakai `rel="nofollow ugc"`, sama seperti kartu hasil pencarian.
- Beranda diindeks; halaman hasil pencarian (`/cari?q=…`) diberi `noindex, follow` sesuai anjuran Google untuk hasil pencarian internal; alamat yang tidak ada menjawab **404** sungguhan.
- `sitemap.xml` berupa indeks sitemap: `/sitemaps/halaman.xml` (beranda, panduan, direktori), `/sitemaps/situs-1.xml` dst. (10.000 situs per berkas, dengan `lastmod` dari perubahan/crawl terakhir), dan `/sitemaps/topik.xml`. Domain panel seluruhnya `Disallow: /` plus header `X-Robots-Tag: noindex, nofollow`.
- **Satu alamat utama:** bila ada lebih dari satu domain pencarian (mis. cekcari.com dan carikan.id), isi `SEO_CANONICAL_URL=https://carikan.id`. Canonical, Open Graph, data terstruktur, sitemap, dan baris `Sitemap:` di `robots.txt` semua domain lalu menunjuk carikan.id, sehingga Google tidak menganggapnya konten ganda. Pengunjung tetap bisa membuka domain lainnya seperti biasa.

Saat go-live di cekcari.com:

1. Isi `.env`: `SEARCH_DOMAIN=cekcari.com`, `SEARCH_URL=https://cekcari.com`, dan domain panel (`PANEL_DOMAIN`).
2. Pasang HTTPS, lalu arahkan `www.cekcari.com` dan `http://` ke `https://cekcari.com` dengan redirect 301 di web server, supaya Google hanya melihat satu alamat.
3. Daftarkan alamat utama (`SEO_CANONICAL_URL`, mis. `https://carikan.id`) di [Google Search Console](https://search.google.com/search-console), salin kode verifikasi ke `GOOGLE_SITE_VERIFICATION`, lalu kirim `https://carikan.id/sitemap.xml`. Ulangi di [Bing Webmaster Tools](https://www.bing.com/webmasters) dengan `BING_SITE_VERIFICATION`.
4. Jangan daftarkan domain panel di Search Console.

## Kecepatan dan cache

- Huruf (DM Sans, Space Grotesk, JetBrains Mono; subset latin, lisensi OFL) disimpan di `public/fonts` dan dimuat dari server sendiri, tanpa Google Fonts. DM Sans dimuat lebih awal (`preload`). Bila hurufnya diganti, ganti juga nama berkasnya karena browser menyimpannya 30 hari.
- `Cache-Control` diatur di `config/static.ts`: `/build/*` (nama ber-hash) disimpan setahun (`immutable`), `/build/manifest.json` dan `/sw.js` selalu `no-cache`, `/fonts/*` 30 hari.
- Beranda dan halaman hasil pencarian ikut di bundel utama (tanpa unduhan potongan kode kedua); service worker dipasang saat browser senggang supaya unduhan offline-nya tidak berebut jaringan dengan halaman pertama.
- Domain pencarian tidak memakai sesi maupun cookie CSRF (`app/middleware/PanelSessionMiddleware.ts`, `app/middleware/DomainShieldMiddleware.ts`): tidak ada login di sana, dan halaman tanpa cookie lebih mudah di-cache CDN. Header keamanan (CSP, X-Frame-Options, HSTS, nosniff) tetap dikirim.
- Logo situs dimuat dengan `referrerpolicy="no-referrer"`, `loading="lazy"`, dan ukuran tetap, karena sebagian situs menolak gambar yang diminta dari domain lain.
- **Cloudflare**: atur *Caching → Browser Cache TTL* ke **Respect Existing Headers** (bawaannya menimpa menjadi 4 jam), dan matikan *Managed robots.txt* agar `robots.txt` dari aplikasi yang dipakai.

## Aplikasi terpasang (PWA)

Domain pencarian bisa dipasang ke layar utama ponsel dan dibuka seperti aplikasi (tanpa bilah alamat). Panel pemilik sengaja tidak dijadikan PWA.

- **Android/Chrome**: muncul ajakan "Pasang carikan.id" di bawah layar; tombol **Pasang** membuka dialog pemasangan asli browser.
- **iPhone/iPad (Safari)**: iOS tidak punya dialog otomatis, jadi ditampilkan petunjuk "Ketuk Bagikan lalu pilih Tambah ke Layar Utama".
- Ajakan tidak muncul lagi selama 30 hari setelah ditutup, dan tidak pernah muncul di dalam aplikasi yang sudah terpasang.
- **Offline**: setelah satu kali kunjungan, beranda dan tampilan aplikasi tetap terbuka tanpa internet. Hasil pencarian selalu diambil langsung dari server (tidak pernah disimpan), jadi saat offline yang tampil adalah pesan "periksa koneksi" dengan tombol muat ulang.

Berkasnya: `public/manifest.webmanifest`, `public/sw.js` (service worker tulisan sendiri, tanpa library), ikon di `public/images/brand/pwa-*.png`, logika di `resources/js/lib/pwa.js`, tampilan ajakan di `resources/js/components/InstallAppPrompt.vue`.

Catatan:

- Service worker didaftarkan sebagai `/sw.js?build=<nama berkas build>`, sehingga **setiap `npm run build` otomatis memicu pembaruan** di browser pengunjung. Berkas build lama dibuang dari cache. Tidak perlu mengubah `sw.js` saat merilis kode baru.
- Naikkan `CACHE_VERSION` di `public/sw.js` hanya bila strategi cache-nya sendiri diubah.
- PWA hanya aktif di HTTPS (atau `localhost`). Aplikasi sudah mengirim `Cache-Control: no-cache` untuk `/sw.js`; jangan ditimpa di web server atau CDN.
- Pemasangan di Android hanya bisa diuji di Chrome sungguhan atau ponsel; browser bawaan editor tidak memunculkan dialog pemasangan.

## Login: Account Center, aktivasi, dan 2FA

Tidak ada pendaftaran atau kata sandi lokal. Alurnya:

1. Pengguna mengisi email + kata sandi **Account Center** di `/masuk`. carikan.id meneruskannya ke Account Center (protokol AES-256-CBC + tanda tangan, sama dengan dash CRM; dijaga test vektor dari `tests/fixtures/accountCenterPhpVectors.json`). Jawaban yang tidak dikenali selalu ditolak.
2. Login pertama membuat akun lokal berperan **member** dengan status **belum aktif**. Pengguna belum bisa masuk sampai **superadmin** mengaktifkannya di menu **Pengguna**.
3. Bila 2FA diwajibkan, pengguna memasukkan kode Google Authenticator/Authy. Yang belum pernah memasang 2FA diminta memindai QR dulu, lalu mendapat 8 recovery code (sekali pakai, disimpan dalam bentuk hash).

Peran disimpan di tabel roles/permissions (seperti lacak-hp dan revenue): `superadmin` dan `member`. Superadmin bisa:

- melihat dan mengelola link **semua member**: daftar link menampilkan pemiliknya (filter *Semua member* / *Link saya*), dan saat menambah link superadmin bisa memilih member pemiliknya,
- membuat **Situs** (grup link, mis. satu merek) di menu **Situs** dan membagikannya ke satu atau beberapa member,
- mengaktifkan/menonaktifkan akun (akun yang dinonaktifkan langsung keluar dari sesi yang sedang berjalan),
- menjadikan akun lain superadmin atau member (tidak bisa mengubah atau menonaktifkan dirinya sendiri),
- **mereset 2FA** pengguna yang ponselnya hilang/ganti (menu **Pengguna** → *Reset 2FA*): kunci dan recovery code lama langsung tidak berlaku, dan saat 2FA diwajibkan pengguna diminta memindai QR baru ketika masuk berikutnya,
- menyalakan/mematikan kewajiban 2FA untuk semua akun di menu **Keamanan**,
- mengelola **whitelist IP** di menu **Keamanan**.

### Whitelist IP

Sama seperti lacak-hp: satu daftar global berisi alamat IP atau rentang CIDR (IPv4/IPv6) beserta keterangan, dengan sakelar nyala/mati.

- Saat aktif, **member** hanya bisa masuk dan memakai panel dari alamat di daftar. Diperiksa saat login **dan** di setiap permintaan, jadi member yang pindah ke jaringan lain langsung keluar.
- **Superadmin selalu dikecualikan**, supaya pengelola tidak bisa mengunci dirinya sendiri dan selalu bisa memperbaiki daftar.
- Pencarian publik tidak pernah dibatasi.
- Whitelist tidak bisa dinyalakan selama daftar kosong, dan alamat terakhir tidak bisa dihapus selama whitelist aktif.
- Di production di belakang nginx/load balancer, **wajib isi `TRUSTED_PROXIES`** (mis. `127.0.0.1`), supaya aplikasi membaca IP asli pengunjung dari `X-Forwarded-For`, bukan IP proxy. Hanya proxy di daftar ini yang dipercaya.

**Masa uji: 2FA saat ini dimatikan.** Nyalakan di menu **Keamanan** sebelum carikan.id dipakai umum. Kunci 2FA yang sudah dipasang pengguna tetap tersimpan saat 2FA dimatikan.

Pengaturan `.env`:

| Kunci | Isi |
|---|---|
| `ACCOUNTCENTER_DRIVER` | `http` (Account Center sungguhan) atau `dummy` (hanya uji; **diabaikan bila `NODE_ENV=production`**, kecuali server uji yang menyalakan `ACCOUNTCENTER_DUMMY_IN_PRODUCTION=true` dengan password dummy minimal 16 karakter) |
| `ACCOUNTCENTER_URI` / `_NAME` / `_SECRET` | Alamat (wajib https), nama klien, dan kunci rahasia dari tim Account Center |
| `ACCOUNTCENTER_DUMMY_PASSWORD` | Kata sandi yang diterima Account Center dummy untuk email apa pun |
| `ACCOUNTCENTER_SUPERADMIN_EMAILS` | Email superadmin awal (dipisah koma); otomatis aktif sebagai superadmin saat login. Tanpa ini tidak ada yang bisa mengaktifkan akun pertama |

Lokal saat ini memakai driver `dummy`: masuk dengan `pemilik.uji@example.com` (superadmin) atau email lain apa pun, kata sandinya nilai `ACCOUNTCENTER_DUMMY_PASSWORD` di `.env`. Email lain akan berstatus belum aktif sampai diaktifkan.

## Keamanan yang perlu diketahui

- Semua permintaan ke situs luar (data situs, logo, crawler) lewat `UrlGuard`: hanya http/https port 80/443, IP privat/reserved ditolak, koneksi dikunci ke IP yang sudah diperiksa (anti DNS rebinding), redirect diperiksa ulang.
- Logo: alamat ikon situs disimpan setelah dipastikan isinya benar-benar gambar (PNG/JPG/WEBP/GIF/ICO/SVG, maks. 512 KB) dan ditampilkan lewat `<img>` langsung dari domain pemiliknya (skrip di dalam SVG tidak berjalan di `<img>`). Bila ikon kemudian hilang, tampilan memakai inisial situs. Bila tidak ada ikon yang layak, domain disimpan tanpa logo; crawl ulang memperbarui alamat logo.
- Sorotan hasil pencarian memakai penanda khusus, bukan HTML, sehingga frontend tidak memakai `v-html`.

## Pengujian

```
node ace test
npm run test:frontend
```

Test backend (Japa) memakai database `cekcari_test` dan pengaturan dari `.env.test` (salin dari `.env`, lalu ubah `NODE_ENV=test`, `DB_DATABASE=cekcari_test`, `SESSION_DRIVER=memory`, `LIMITER_STORE=memory`, `CRAWLER_DELAY_MS=0`). Tidak ada permintaan HTTP sungguhan ke situs luar.

## Production

Domain: isi `SEARCH_DOMAIN` dan `PANEL_DOMAIN` dengan nama host sebenarnya (tanpa `https://`), arahkan keduanya ke server yang sama. Build: `node ace build`, lalu jalankan `node build/bin/server.js` dan `node build/ace.js queue:work` (mis. lewat PM2).

Panduan pemasangan langkah demi langkah (PM2, Nginx + sertifikat, pindah ke cekcari.com): [DEPLOY.md](DEPLOY.md).

Login: `NODE_ENV=production`, `TRUSTED_PROXIES` sesuai proxy di depan aplikasi, `ACCOUNTCENTER_DRIVER=http`, isi `ACCOUNTCENTER_URI`/`_NAME`/`_SECRET` dan `ACCOUNTCENTER_SUPERADMIN_EMAILS`, kosongkan `ACCOUNTCENTER_DUMMY_PASSWORD`. Setelah masa uji, nyalakan 2FA di menu **Keamanan**.

Keamanan production (wajib):

- `NODE_ENV=production` (pesan galat teknis tidak pernah tampil ke pengunjung; cookie sesi otomatis hanya lewat HTTPS).
- `TRUSTED_PROXIES` diisi alamat proxy yang sebenarnya, **jangan `*`**: dengan `*` siapa pun bisa memalsukan IP lewat header `X-Forwarded-For` dan melewati whitelist IP.
- `ACCOUNTCENTER_DUMMY_PASSWORD` dikosongkan.
- Login 2FA: 5 kode salah mengunci 2FA akun itu selama 15 menit (dihitung per akun, bukan per percobaan login).

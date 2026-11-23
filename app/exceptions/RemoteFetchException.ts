/**
 * Kegagalan mengambil halaman situs milik user. Pesannya aman ditampilkan ke pengguna.
 */
export class RemoteFetchException extends Error {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options)
        this.name = 'RemoteFetchException'
    }
}

/**
 * Situs ada dan menjawab, tetapi menolak pembaca otomatis (mis. tantangan bot Cloudflare). Isinya
 * tidak bisa dibaca, jadi pemilik mengisi data link sendiri; crawler tidak berusaha menembusnya.
 */
export class SiteBotBlockedException extends RemoteFetchException {
    constructor(readonly status: number) {
        super(`Situs ini menolak pembaca otomatis (kode ${status}).`)
        this.name = 'SiteBotBlockedException'
    }
}

/**
 * Halaman yang didaftarkan ternyata mengalihkan ke domain lain, sehingga tidak ada halaman
 * di situs yang didaftarkan yang bisa dibaca.
 */
export class SiteRedirectedException extends RemoteFetchException {
    constructor(readonly targetUrl: string) {
        super(`Link ini mengalihkan ke domain lain (${targetUrl}).`)
        this.name = 'SiteRedirectedException'
    }
}

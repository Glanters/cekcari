/**
 * Setara Str::slug di Laravel: huruf beraksen menjadi huruf dasar, selain huruf/angka menjadi "-".
 * Dipakai untuk slug tag dan alamat halaman direktori situs.
 */
export function slugOf(name: string): string {
    return name
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
}

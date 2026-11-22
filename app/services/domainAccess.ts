import db from '@adonisjs/lucid/services/db'
import Domain from '#models/domain'
import type User from '#models/user'
import { AuthorizationException, PERMISSIONS, hasPermission } from '#services/permissions'

/**
 * Domain aktif (belum dihapus) beserta data yang dibutuhkan presentPanelDomain. Tidak ada → 404.
 */
export function panelDomainQuery() {
    return Domain.query()
        .withScopes((scopes) => scopes.active())
        .preload('user')
        .preload('site')
        .preload('tags', (query) => query.orderBy('domain_tag.id'))
        .withCount('pages')
}

export function findPanelDomain(id: number): Promise<Domain> {
    return panelDomainQuery().where('domains.id', id).firstOrFail()
}

/**
 * Id situs aktif yang dibagikan ke pengguna ini (urut nama). Situs yang sudah dihapus tidak dihitung.
 */
export async function memberSiteIds(user: User): Promise<number[]> {
    const rows = await db
        .from('site_user')
        .join('sites', 'sites.id', 'site_user.site_id')
        .whereNull('sites.deleted_at')
        .where('site_user.user_id', user.id)
        .orderBy('sites.name')
        .select('sites.id')

    return rows.map((row) => Number(row.id))
}

// Kueri model (Domain.query()) maupun kueri biasa (db.from) sama-sama punya where(callback).
type WhereCapable = { where(callback: (builder: any) => void): unknown }

/**
 * Aturan akses link untuk member, sebagai syarat kueri (tabel domains boleh beralias, mis. "d"):
 * link di situs yang dibagikan kepadanya, atau link lama tanpa situs miliknya sendiri.
 * Dipakai bersama oleh daftar link, statistik, dan pemeriksaan satu link supaya aturannya sama.
 */
export function whereAccessibleTo(query: WhereCapable, user: User, table = 'domains'): void {
    query.where((access) => {
        access
            .whereIn(
                `${table}.site_id`,
                db
                    .from('site_user')
                    .join('sites', 'sites.id', 'site_user.site_id')
                    .whereNull('sites.deleted_at')
                    .where('site_user.user_id', user.id)
                    .select('site_user.site_id')
            )
            .orWhere((ownLegacy: any) =>
                ownLegacy.whereNull(`${table}.site_id`).where(`${table}.user_id`, user.id)
            )
    })
}

async function isAccessibleTo(user: User, domain: Domain): Promise<boolean> {
    if (domain.siteId === null) {
        return domain.userId === user.id
    }

    const siteIds = await memberSiteIds(user)

    return siteIds.includes(Number(domain.siteId))
}

// Member lewat situs yang dibagikan (atau link lamanya sendiri); superadmin lewat domains.view_all / manage_all.
export async function canViewDomain(user: User, domain: Domain): Promise<boolean> {
    return (await isAccessibleTo(user, domain)) || hasPermission(user, PERMISSIONS.viewAllDomains)
}

export async function canManageDomain(user: User, domain: Domain): Promise<boolean> {
    return (await isAccessibleTo(user, domain)) || hasPermission(user, PERMISSIONS.manageAllDomains)
}

export async function authorizeDomainView(user: User, domain: Domain): Promise<void> {
    if (!(await canViewDomain(user, domain))) {
        throw new AuthorizationException('Anda tidak berhak mengakses data ini.')
    }
}

export async function authorizeDomainManagement(user: User, domain: Domain): Promise<void> {
    if (!(await canManageDomain(user, domain))) {
        throw new AuthorizationException('Anda tidak berhak mengakses data ini.')
    }
}

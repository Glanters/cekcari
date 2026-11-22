import type Site from '#models/Site'

/**
 * Situs untuk panel. Relasi members dan jumlah link ($extras.domains_count) wajib sudah dimuat.
 * Email member hanya untuk pengelola situs (superadmin); member lain cukup melihat nama rekannya.
 */
export function presentSite(site: Site, canManageSites: boolean) {
    return {
        id: site.id,
        name: site.name,
        domains_count: Number(site.$extras.domains_count ?? 0),
        members: site.members.map((member) => ({
            id: member.id,
            name: member.name,
            email: canManageSites ? member.email : null,
        })),
        created_at: site.createdAt.toISO({ suppressMilliseconds: true }),
        updated_at: site.updatedAt.toISO({ suppressMilliseconds: true }),
    }
}

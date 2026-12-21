import type Domain from '#models/domain'
import { isoOf } from '#presenters/panelDomainPresenter'

/**
 * Satu baris tabel Aduan: status blokir Nawala (otomatis) dan hasil cek aduan. complaint_checked_by
 * kosong berarti hasilnya dari pengecekan otomatis, bukan dicatat superadmin.
 * Relasi site dan complaintChecker wajib sudah dimuat.
 */
export function presentComplaintDomain(domain: Domain) {
    return {
        id: domain.id,
        url: domain.url,
        host: domain.host,
        title: domain.title,
        site: domain.site ? { id: domain.site.id, name: domain.site.name } : null,
        nawala_status: domain.nawalaStatus,
        nawala_checked_at: isoOf(domain.nawalaCheckedAt),
        complaint_status: domain.complaintStatus,
        complaint_checked_at: isoOf(domain.complaintCheckedAt),
        complaint_checked_by: domain.complaintChecker
            ? { id: domain.complaintChecker.id, name: domain.complaintChecker.name }
            : null,
    }
}

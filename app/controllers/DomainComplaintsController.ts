import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import Domain from '#models/domain'
import { complaintCheckState } from '#services/complaintCheckState'
import { presentComplaintDomain } from '#presenters/complaintDomainPresenter'
import { PERMISSIONS, authorize } from '#services/permissions'
import { paginated, paginationMeta, paginationOf, success } from '#support/apiResponse'
import { containsPattern } from '#support/likePattern'
import {
    type ComplaintFilter,
    complaintCheckValidator,
    complaintIndexValidator,
} from '#validators/complaintValidator'

const CHECK_MESSAGES = {
    reported: 'ditandai ada aduan',
    clear: 'ditandai tidak ada aduan',
}

function complaintDomainQuery() {
    return Domain.query()
        .withScopes((scopes) => scopes.active())
        .preload('site')
        .preload('complaintChecker')
}

// Kueri model (Domain.query()) maupun kueri biasa (db.from) sama-sama punya where dan whereNull.
type FilterCapable = {
    where(column: string, value: string): unknown
    whereNull(column: string): unknown
}

function applyFilter(query: FilterCapable, filter: ComplaintFilter): void {
    if (filter === 'nawala_blocked') {
        query.where('domains.nawala_status', 'blocked')
    } else if (filter === 'unchecked') {
        query.whereNull('domains.complaint_status')
    } else {
        query.where('domains.complaint_status', filter)
    }
}

/**
 * Menu Aduan (khusus superadmin): semua link beserta status blokir Nawala dan hasil cek aduannya.
 * Hasil cek aduan diisi worker antrean (ComplaintRefresher); superadmin bisa mencatat atau
 * mengoreksinya sendiri di sini.
 */
export default class DomainComplaintsController {
    async index(ctx: HttpContext) {
        await authorize(ctx.auth.getUserOrFail(), PERMISSIONS.manageComplaints)

        const {
            q,
            site_id: siteId,
            status,
        } = await ctx.request.validateUsing(complaintIndexValidator)
        const { page, perPage } = paginationOf(ctx)
        const keyword = q ?? ''

        const paginator = await complaintDomainQuery()
            .if(siteId !== undefined, (query) => query.where('domains.site_id', siteId as number))
            .if(status !== undefined, (query) => applyFilter(query, status as ComplaintFilter))
            .if(keyword !== '', (query) =>
                query.where((match) =>
                    match
                        .whereILike('domains.title', containsPattern(keyword))
                        .orWhereILike('domains.url', containsPattern(keyword))
                )
            )
            // Urut alamat agar cermin satu merek berdekatan saat dicek satu per satu.
            .orderBy('domains.host')
            .orderBy('domains.id')
            .paginate(page, perPage)

        return paginated(
            ctx,
            'Data aduan berhasil diambil',
            paginator.all().map(presentComplaintDomain),
            paginationMeta(paginator),
            {
                summary: await this.summaryOf(siteId),
                automatic_check: await this.automaticCheck(),
            }
        )
    }

    async update(ctx: HttpContext) {
        const checker = ctx.auth.getUserOrFail()
        await authorize(checker, PERMISSIONS.manageComplaints)

        const domain = await complaintDomainQuery().where('domains.id', ctx.params.id).firstOrFail()
        const { status } = await ctx.request.validateUsing(complaintCheckValidator)

        // Lewat kueri, bukan domain.save(): updated_at tidak ikut berubah, sehingga tanggal
        // "Diperbarui" di halaman publik dan lastmod sitemap tidak bergeser karena catatan internal.
        await Domain.query().where('id', domain.id).update({
            complaint_status: status,
            complaint_checked_at: DateTime.now().toJSDate(),
            complaint_checked_by: checker.id,
        })

        return success(
            ctx,
            `${domain.host} ${CHECK_MESSAGES[status]}`,
            presentComplaintDomain(
                await complaintDomainQuery().where('domains.id', domain.id).firstOrFail()
            )
        )
    }

    // Dipakai panel untuk memberi tahu bila pengecekan otomatis berhenti, mis. ditolak situs sumber.
    private async automaticCheck() {
        const state = await complaintCheckState()
        const row = await db
            .from('domains')
            .whereNull('deleted_at')
            .whereNull('complaint_checked_by')
            .max('complaint_checked_at as checked_at')
            .first()

        return {
            condition: state?.condition ?? null,
            retry_at: state?.retryAt ?? null,
            last_checked_at: row.checked_at?.toISOString() ?? null,
        }
    }

    // Rekapan mengikuti saringan situs saja, supaya angkanya tetap sama saat tabel disaring per status.
    private async summaryOf(siteId: number | undefined) {
        const counts = await db
            .from('domains')
            .whereNull('domains.deleted_at')
            .if(siteId !== undefined, (query) => query.where('domains.site_id', siteId as number))
            .select(
                db.raw('COUNT(*) AS total'),
                db.raw("COUNT(*) FILTER (WHERE complaint_status = 'reported') AS reported"),
                db.raw("COUNT(*) FILTER (WHERE complaint_status = 'clear') AS clear"),
                db.raw('COUNT(*) FILTER (WHERE complaint_status IS NULL) AS unchecked'),
                db.raw("COUNT(*) FILTER (WHERE nawala_status = 'blocked') AS nawala_blocked")
            )
            .first()

        return {
            total: Number(counts.total),
            reported: Number(counts.reported),
            clear: Number(counts.clear),
            unchecked: Number(counts.unchecked),
            nawala_blocked: Number(counts.nawala_blocked),
        }
    }
}

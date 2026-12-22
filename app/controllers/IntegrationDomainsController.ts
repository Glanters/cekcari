import type { HttpContext } from '@adonisjs/core/http'
import Domain from '#models/domain'
import { paginated, paginationMeta, paginationOf } from '#support/apiResponse'

const DEFAULT_PER_PAGE = 100
const MAX_PER_PAGE = 500

/**
 * Daftar link yang tersimpan di carikan.id untuk aplikasi lain (mis. Aduan) yang memantaunya.
 * Hanya baca, dan hanya kolom yang dibutuhkan untuk pemantauan; link yang dihapus tidak ikut.
 */
export default class IntegrationDomainsController {
    async index(ctx: HttpContext) {
        const { page, perPage } = paginationOf(ctx, DEFAULT_PER_PAGE, MAX_PER_PAGE)
        const paginator = await Domain.query()
            .withScopes((scopes) => scopes.active())
            .orderBy('domains.id', 'asc')
            .paginate(page, perPage)

        const items = paginator.all().map((domain) => ({
            id: domain.id,
            url: domain.url,
            host: domain.host,
            title: domain.title,
            created_at: domain.createdAt.toISO(),
            updated_at: domain.updatedAt.toISO(),
        }))

        return paginated(ctx, 'Data berhasil diambil', items, paginationMeta(paginator))
    }
}

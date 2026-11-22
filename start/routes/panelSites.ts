import router from '@adonisjs/core/services/router'
import { domains } from '#config/cekcari'
import { middleware } from '#start/kernel'

const SitesController = () => import('#controllers/SitesController')
const DomainSitesController = () => import('#controllers/DomainSitesController')

/**
 * Situs (grup link) yang dibagikan ke member. Daftar boleh dibuka member (situs miliknya);
 * membuat, mengubah, menghapus, dan memindahkan link antarsitus diperiksa izinnya di controller.
 */
router
    .group(() => {
        router.get('sites', [SitesController, 'index'])
        router.post('sites', [SitesController, 'store'])
        router.put('sites/:id', [SitesController, 'update']).where('id', router.matchers.number())
        router
            .delete('sites/:id', [SitesController, 'destroy'])
            .where('id', router.matchers.number())
        router
            .put('domains/:id/site', [DomainSitesController, 'update'])
            .where('id', router.matchers.number())
    })
    .prefix('/api/v1')
    .domain(domains.panel)
    .use([middleware.auth(), middleware.active(), middleware.ipWhitelist()])

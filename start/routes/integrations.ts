import router from '@adonisjs/core/services/router'
import { domains } from '#config/cekcari'
import { middleware } from '#start/kernel'

const IntegrationDomainsController = () => import('#controllers/IntegrationDomainsController')

// API untuk aplikasi lain milik perusahaan, memakai token (bukan sesi login). Hanya di domain panel.
router
    .group(() => {
        router.get('domains', [IntegrationDomainsController, 'index'])
    })
    .domain(domains.panel)
    .prefix('/api/v1/integrations')
    .use(middleware.integrationToken())

import router from '@adonisjs/core/services/router'
import { domains } from '#config/cekcari'
import { middleware } from '#start/kernel'
import { throttleRemoteFetch } from '#start/limiter'

const UsersController = () => import('#controllers/UsersController')
const UserActivationsController = () => import('#controllers/UserActivationsController')
const UserRolesController = () => import('#controllers/UserRolesController')
const UserTwoFactorsController = () => import('#controllers/UserTwoFactorsController')
const SecuritySettingsController = () => import('#controllers/SecuritySettingsController')
const IpWhitelistEntriesController = () => import('#controllers/IpWhitelistEntriesController')
const BlockedKeywordsController = () => import('#controllers/BlockedKeywordsController')
const DomainComplaintsController = () => import('#controllers/DomainComplaintsController')
const TelegramSettingsController = () => import('#controllers/TelegramSettingsController')
const IntegrationTokensController = () => import('#controllers/IntegrationTokensController')

/**
 * Khusus superadmin; izin (manage-users / manage-security / blocked_keywords.manage /
 * complaints.manage) diperiksa di setiap controller.
 */
router
    .group(() => {
        router.get('users', [UsersController, 'index'])
        router
            .put('users/:id/activation', [UserActivationsController, 'update'])
            .where('id', router.matchers.number())
        router
            .put('users/:id/role', [UserRolesController, 'update'])
            .where('id', router.matchers.number())
        router
            .delete('users/:id/two-factor', [UserTwoFactorsController, 'destroy'])
            .where('id', router.matchers.number())
        router.get('security-settings', [SecuritySettingsController, 'show'])
        router.put('security-settings', [SecuritySettingsController, 'update'])
        router.get('integration-token', [IntegrationTokensController, 'show'])
        router.post('integration-token', [IntegrationTokensController, 'store'])
        router.delete('integration-token', [IntegrationTokensController, 'destroy'])
        router.get('ip-whitelist-entries', [IpWhitelistEntriesController, 'index'])
        router.post('ip-whitelist-entries', [IpWhitelistEntriesController, 'store'])
        router
            .delete('ip-whitelist-entries/:id', [IpWhitelistEntriesController, 'destroy'])
            .where('id', router.matchers.number())
        router.get('blocked-keywords', [BlockedKeywordsController, 'index'])
        router.post('blocked-keywords', [BlockedKeywordsController, 'store'])
        router
            .delete('blocked-keywords/:id', [BlockedKeywordsController, 'destroy'])
            .where('id', router.matchers.number())
        router.get('domain-complaints', [DomainComplaintsController, 'index'])
        router
            .put('domains/:id/complaint', [DomainComplaintsController, 'update'])
            .where('id', router.matchers.number())
        router.get('telegram-settings', [TelegramSettingsController, 'show'])
        router.put('telegram-settings', [TelegramSettingsController, 'update'])
        router.delete('telegram-settings', [TelegramSettingsController, 'destroy'])
        router
            .post('telegram-settings/test-messages', [TelegramSettingsController, 'sendTest'])
            .use(throttleRemoteFetch)
    })
    .prefix('/api/v1')
    .domain(domains.panel)
    .use([middleware.auth(), middleware.active(), middleware.ipWhitelist()])

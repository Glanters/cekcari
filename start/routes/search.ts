import router from '@adonisjs/core/services/router'
import { domains } from '#config/cekcari'
import { throttleSearch, throttleSiteIcons, throttleWebSearch } from '#start/limiter'

const SearchResultsController = () => import('#controllers/SearchResultsController')
const WebResultsController = () => import('#controllers/WebResultsController')
const VisitTrackingController = () => import('#controllers/VisitTrackingController')
const SiteIconsController = () => import('#controllers/SiteIconsController')

// API pencarian publik: hanya di domain pencarian (utama dan tambahan), tidak di panel.
// Rute yang terikat domain tidak pernah jatuh ke rute domain lain, jadi didaftarkan per domain.
for (const host of domains.allSearch) {
    router
        .group(() => {
            router.get('/search-results', [SearchResultsController, 'index'])
            // Hasil web luar, diminta halaman hasil hanya saat carikan.id tidak menemukan situs.
            router.get('/web-results', [WebResultsController, 'index']).use(throttleWebSearch)
            // Statistik kunjungan dan klik, dikirim browser pengunjung lewat navigator.sendBeacon.
            router.post('/visits', [VisitTrackingController, 'storeVisit'])
            router.post('/domain-clicks', [VisitTrackingController, 'storeClick'])
            router.post('/app-events', [VisitTrackingController, 'storeAppEvent'])
        })
        .prefix('/api/v1')
        .domain(host)
        .use(throttleSearch)

    // Ikon hasil web: satu halaman hasil memintanya hingga 10 sekaligus, jadi batasnya terpisah dari pencarian.
    router
        .get('/api/v1/site-icons/:host', [SiteIconsController, 'show'])
        .domain(host)
        .use(throttleSiteIcons)
}

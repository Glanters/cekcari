import { createSpa } from '@/lib/createSpa';
import { trackAppEvent, trackVisit } from '@/lib/analytics';
import { getLocalStorage, isRunningStandalone, setupPwa } from '@/lib/pwa';
import router from '@/router/search';

setupPwa();

// Browser hanya memberi tahu pemasangan di Android ("appinstalled"); iPhone tidak pernah memberi tahu.
window.addEventListener('appinstalled', () => trackAppEvent(getLocalStorage(), 'app_install'));

// Dibuka dari ikon di layar utama atau aplikasi Android: dihitung sebagai pengguna aplikasi, juga di iPhone.
if (isRunningStandalone()) {
    trackAppEvent(getLocalStorage(), 'app_open');
}

// Setiap halaman yang dibuka pengunjung dihitung sebagai satu kunjungan.
router.afterEach((to, from, failure) => {
    if (!failure) {
        trackVisit(getLocalStorage());
    }
});

createSpa(router);

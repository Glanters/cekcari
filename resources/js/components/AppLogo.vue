<script setup>
import { APP_NAME, APP_TAGLINE } from '@/lib/brand';

defineProps({
    size: { type: String, default: 'md', validator: (value) => ['md', 'lg'].includes(value) },
    // "light" untuk latar gelap (halaman pengunjung), "dark" untuk latar terang (panel).
    tone: { type: String, default: 'dark', validator: (value) => ['light', 'dark'].includes(value) },
    // Di ponsel hanya ikon yang tampil (lebih besar agar mudah disentuh) supaya header muat satu baris.
    isMarkOnlyOnMobile: { type: Boolean, default: false },
});

const appName = APP_NAME;
// Akhiran domain (.id) diberi warna emas agar nama terbaca sebagai alamat yang bisa diketik.
const nameStem = APP_NAME.slice(0, APP_NAME.indexOf('.'));
const nameSuffix = APP_NAME.slice(nameStem.length);
</script>

<template>
    <RouterLink
        to="/"
        class="group inline-flex items-center rounded-xl"
        :class="size === 'lg' ? 'gap-4 sm:gap-5' : 'gap-2.5'"
        :aria-label="`${appName} — halaman utama`"
    >
        <!-- Logo resmi; teks alternatif kosong karena nama aplikasi sudah ada di aria-label tautan. -->
        <img
            src="/images/brand/cekcari-logo-128.png"
            srcset="/images/brand/cekcari-logo-128.png 1x, /images/brand/cekcari-logo-256.png 2x"
            width="128"
            height="128"
            alt=""
            class="shrink-0 drop-shadow-lg transition-transform duration-300 motion-safe:group-hover:scale-105"
            :class="[size === 'lg' ? 'size-16 sm:size-20 lg:size-24' : 'size-11', { 'max-sm:size-12': isMarkOnlyOnMobile }]"
        />

        <!-- Nama merek dengan keterangan di bawahnya. -->
        <span class="inline-flex flex-col" :class="{ 'max-sm:sr-only': isMarkOnlyOnMobile }" aria-hidden="true">
            <span
                class="font-display leading-none font-semibold tracking-tight"
                :class="[
                    size === 'lg' ? 'text-5xl sm:text-6xl' : 'text-2xl',
                    tone === 'light' ? 'text-ink-50' : 'text-ink-900',
                ]"
            >
                {{ nameStem }}<span :class="tone === 'light' ? 'text-brand-300' : 'text-brand-600'">{{ nameSuffix }}</span>
            </span>
            <!-- Keterangan rata kiri dengan huruf isi, sedikit lebih sempit dari nama merek agar nama tetap jadi pusat. -->
            <span
                class="leading-none tracking-wide whitespace-nowrap"
                :class="[
                    size === 'lg' ? 'mt-3 pl-0.5 text-base sm:mt-4 sm:text-lg' : 'mt-1.5 pl-px text-xs',
                    tone === 'light' ? 'text-ink-300' : 'text-ink-500',
                ]"
            >
                {{ APP_TAGLINE }}
            </span>
        </span>
    </RouterLink>
</template>

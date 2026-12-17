<script setup>
import { computed, nextTick, onMounted, ref } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import dayjs from 'dayjs';
import { ArrowLeft, CircleAlert, FileDown, LoaderCircle, Minus, TrendingDown, TrendingUp } from 'lucide-vue-next';
import AppButton from '@/components/AppButton.vue';
import DailyStatisticsChart from '@/components/DailyStatisticsChart.vue';
import EmptyState from '@/components/EmptyState.vue';
import GoldButton from '@/components/GoldButton.vue';
import KeywordRankList from '@/components/KeywordRankList.vue';
import http from '@/lib/http';
import { getErrorMessage } from '@/lib/apiErrors';
import { APP_NAME } from '@/lib/brand';
import { useAuthStore } from '@/stores/auth';
import {
    dayCount,
    formatPercent,
    formatPeriod,
    percentChange,
    periodFromQuery,
    periodToParams,
    previousPeriod,
    reportDocumentTitle,
    reportHighlights,
    todayInJakarta,
} from '@/lib/statisticsReport';

// Laporan memuat situs yang mendapat klik, paling banyak sejumlah ini supaya PDF tetap beberapa halaman saja.
const MAX_REPORT_SITES = 100;
const SITES_PER_REQUEST = 50;

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();

const requestedPeriod = periodFromQuery(route.query);
const shouldPrintOnLoad = route.query.cetak === '1';

const summary = ref(null);
const previousSummary = ref(null);
const daily = ref(null);
const insights = ref(null);
const previousInsights = ref(null);
const sites = ref([]);
const totalSites = ref(0);
const isLoading = ref(true);
const isChartReady = ref(false);
const errorMessage = ref('');
const generatedAt = dayjs();
let hasPrinted = false;

const canViewAll = computed(() => summary.value?.can_view_all === true);
const period = computed(() => summary.value?.period ?? null);
const periodLength = computed(() => (period.value ? dayCount(period.value.from, period.value.to) : 0));
const comparedPeriod = computed(() => (period.value && requestedPeriod.range !== 'all' ? previousPeriod(period.value) : null));
const hasChart = computed(() => periodLength.value > 1);
const isReady = computed(() => !isLoading.value && !errorMessage.value && (!hasChart.value || isChartReady.value));

const formatNumber = (value, fractionDigits = 0) =>
    Number(value ?? 0).toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: fractionDigits });
const formatDay = (date) => dayjs(date).format('dddd, D MMMM YYYY');

function changeOf(current, previous) {
    if (!previousSummary.value) {
        return null;
    }

    const percent = percentChange(current, previous);

    if (percent === null) {
        return { icon: Minus, text: 'Periode sebelumnya kosong' };
    }

    if (percent === 0) {
        return { icon: Minus, text: 'Sama dengan periode sebelumnya' };
    }

    return {
        icon: percent > 0 ? TrendingUp : TrendingDown,
        text: `${percent > 0 ? 'Naik' : 'Turun'} ${formatPercent(Math.abs(percent))} dari periode sebelumnya`,
    };
}

const figures = computed(() => {
    if (!summary.value) {
        return [];
    }

    const previous = previousSummary.value;
    const clickFigures = [
        {
            label: 'Klik ke situs',
            value: summary.value.clicks.total,
            change: changeOf(summary.value.clicks.total, previous?.clicks.total),
        },
        {
            label: 'Pengunjung yang mengklik',
            value: summary.value.clicks.unique,
            change: changeOf(summary.value.clicks.unique, previous?.clicks.unique),
        },
    ];

    if (!canViewAll.value) {
        return clickFigures;
    }

    return [
        {
            label: 'Pengunjung',
            value: summary.value.visitors.unique,
            change: changeOf(summary.value.visitors.unique, previous?.visitors.unique),
        },
        {
            label: 'Kunjungan',
            value: summary.value.visitors.visits,
            change: changeOf(summary.value.visitors.visits, previous?.visitors.visits),
        },
        ...clickFigures,
    ];
});

// Pencarian dan aplikasi berlaku untuk seluruh carikan.id, jadi hanya ada di laporan superadmin.
const appFigures = computed(() => {
    if (!insights.value) {
        return [];
    }

    const { searches, app } = insights.value;
    const previous = previousInsights.value;
    const figure = (label, value, previousValue) => ({
        label,
        value,
        change: previous ? changeOf(value, previousValue) : null,
    });

    return [
        figure('Pencarian', searches.total, previous?.searches.total),
        figure('Unduhan aplikasi', app.apk_downloads, previous?.app.apk_downloads),
        figure('Dipasang ke layar utama', app.app_installs, previous?.app.app_installs),
        figure('Pengguna aplikasi', app.app_users, previous?.app.app_users),
    ];
});

const highlights = computed(() => {
    if (!summary.value || !daily.value) {
        return [];
    }

    const facts = reportHighlights(daily.value.items, summary.value, canViewAll.value);
    const rows = [];

    if (canViewAll.value) {
        rows.push({ label: 'Rata-rata pengunjung per hari', value: formatNumber(facts.averageVisitors, 1) });
        rows.push({
            label: 'Hari dengan pengunjung terbanyak',
            value: facts.busiestVisitorDay
                ? `${formatDay(facts.busiestVisitorDay.date)} (${formatNumber(facts.busiestVisitorDay.value)})`
                : 'Belum ada pengunjung',
        });
    }

    rows.push({ label: 'Rata-rata klik per hari', value: formatNumber(facts.averageClicks, 1) });
    rows.push({
        label: 'Hari dengan klik terbanyak',
        value: facts.busiestClickDay
            ? `${formatDay(facts.busiestClickDay.date)} (${formatNumber(facts.busiestClickDay.value)})`
            : 'Belum ada klik',
    });

    if (canViewAll.value) {
        rows.push({
            label: 'Pengunjung yang mengklik situs',
            value: facts.clickThroughRate === null ? 'Belum ada pengunjung' : `${formatPercent(facts.clickThroughRate, 1)} dari pengunjung`,
        });
    }

    rows.push({ label: 'Situs yang mendapat klik', value: `${formatNumber(sites.value.length)} dari ${formatNumber(totalSites.value)} situs` });

    return rows;
});

// Jumlah link dan yang paling banyak diklik; satu link tanpa situs cukup alamatnya.
function siteSummary(site) {
    const host = site.top_link?.host ?? '';
    const linkCount = `${formatNumber(site.links)} link`;
    const summary =
        site.links === 1 && site.kind === 'link'
            ? host
            : site.top_link && site.top_link.clicks > 0
              ? `${linkCount}, terbanyak ${host}`
              : linkCount;

    return site.kind === 'link' ? `${summary} · belum masuk situs` : summary;
}

const scopeLabel = computed(() => (canViewAll.value ? 'Semua situs di carikan.id' : 'Situs yang Anda kelola'));

// Situs diurutkan server dari klik terbanyak, jadi pengambilan berhenti di situs pertama tanpa klik.
async function loadClickedSites(params, firstPage) {
    const clicked = [];
    let pageItems = firstPage.items;

    for (let page = 1; ; page += 1) {
        const pageClicked = pageItems.filter((site) => site.clicks > 0);
        clicked.push(...pageClicked);

        const hasReachedUnclicked = pageClicked.length < pageItems.length;

        if (hasReachedUnclicked || page >= firstPage.pagination.last_page || clicked.length >= MAX_REPORT_SITES) {
            break;
        }

        const response = await http.get('/statistics', { params: { ...params, page: page + 1, per_page: SITES_PER_REQUEST } });
        pageItems = response.data.data.items;
    }

    return clicked.slice(0, MAX_REPORT_SITES);
}

async function loadReport() {
    isLoading.value = true;
    errorMessage.value = '';
    const params = periodToParams(requestedPeriod);

    try {
        const [summaryResponse, dailyResponse] = await Promise.all([
            http.get('/statistics', { params: { ...params, page: 1, per_page: SITES_PER_REQUEST } }),
            http.get('/statistics/daily-recaps', { params }),
        ]);
        const { items, pagination, ...rest } = summaryResponse.data.data;
        const loadedPeriod = rest.period;
        const comparison = requestedPeriod.range === 'all' ? null : previousPeriod(loadedPeriod);

        const none = Promise.resolve(null);
        const [clickedSites, previousResponse, insightsResponse, previousInsightsResponse] = await Promise.all([
            loadClickedSites(params, { items, pagination }),
            comparison ? http.get('/statistics', { params: { ...comparison, per_page: 1 } }) : none,
            rest.can_view_all ? http.get('/statistics/insights', { params }) : none,
            rest.can_view_all && comparison ? http.get('/statistics/insights', { params: comparison }) : none,
        ]);

        summary.value = rest;
        daily.value = dailyResponse.data.data;
        sites.value = clickedSites;
        totalSites.value = pagination.total;
        previousSummary.value = previousResponse?.data.data ?? null;
        insights.value = insightsResponse?.data.data ?? null;
        previousInsights.value = previousInsightsResponse?.data.data ?? null;
        document.title = reportDocumentTitle(loadedPeriod);
    } catch (error) {
        errorMessage.value = getErrorMessage(error);
    } finally {
        isLoading.value = false;
    }
}

async function printReport() {
    // Huruf harus sudah termuat; bila belum, PDF memakai huruf cadangan dan tata letaknya bergeser.
    await document.fonts.ready;
    window.print();
}

async function onChartRendered() {
    isChartReady.value = true;
    await printWhenRequested();
}

async function printWhenRequested() {
    if (!shouldPrintOnLoad || !isReady.value || hasPrinted) {
        return;
    }

    hasPrinted = true;

    // Jendela cetak hanya dibuka sekali; memuat ulang halaman tidak membukanya lagi.
    router.replace({ query: periodToParams(requestedPeriod) });
    await nextTick();
    await printReport();
}

onMounted(async () => {
    await loadReport();
    await printWhenRequested();
});
</script>

<template>
    <div class="min-h-dvh bg-ink-100 print:min-h-0 print:bg-transparent">
        <div class="sticky top-0 z-10 border-b border-ink-200 bg-surface/95 backdrop-blur print:hidden">
            <div class="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
                <RouterLink
                    :to="{ name: 'statistics', query: periodToParams(requestedPeriod) }"
                    class="inline-flex items-center gap-2 rounded-lg text-sm font-medium text-ink-700 hover:text-ink-950"
                >
                    <ArrowLeft class="size-4" aria-hidden="true" />
                    Kembali ke statistik
                </RouterLink>
                <div class="flex items-center gap-3">
                    <p class="hidden text-xs text-ink-500 md:block">Di jendela cetak, pilih tujuan "Simpan sebagai PDF".</p>
                    <GoldButton type="button" size="sm" :is-disabled="!isReady" @click="printReport">
                        <FileDown class="size-4" aria-hidden="true" />
                        Simpan PDF
                    </GoldButton>
                </div>
            </div>
        </div>

        <main class="mx-auto max-w-4xl px-4 py-8 sm:px-6 print:max-w-none print:p-0">
            <div v-if="isLoading" class="flex items-center justify-center gap-3 py-32 text-ink-500" role="status">
                <LoaderCircle class="size-5 animate-spin" aria-hidden="true" />
                Menyusun laporan…
            </div>

            <div v-else-if="errorMessage" class="rounded-3xl border border-ink-200 bg-surface">
                <EmptyState :icon="CircleAlert" title="Laporan gagal disusun" :description="errorMessage">
                    <AppButton variant="secondary" @click="loadReport">Coba lagi</AppButton>
                </EmptyState>
            </div>

            <article
                v-else
                class="rounded-2xl bg-surface p-6 text-ink-900 shadow-card print-exact sm:p-10 print:rounded-none print:p-0 print:shadow-none"
                aria-labelledby="report-heading"
            >
                <header class="flex items-start justify-between gap-6 border-b-2 border-ink-900 pb-5">
                    <div class="flex items-center gap-3">
                        <img src="/images/brand/cekcari-logo-128.png" width="128" height="128" alt="" class="size-11" />
                        <div>
                            <p class="font-display text-xl leading-none font-semibold tracking-tight">{{ APP_NAME }}</p>
                            <p class="mt-1 text-xs text-ink-500">Laporan statistik pengunjung dan klik</p>
                        </div>
                    </div>
                    <p class="font-mono text-xs text-ink-500 text-right">
                        Dibuat {{ generatedAt.format('D MMMM YYYY, HH.mm') }} WIB
                    </p>
                </header>

                <section class="mt-6">
                    <h1 id="report-heading" class="font-display text-3xl font-semibold tracking-tight">{{ formatPeriod(period.from, period.to) }}</h1>
                    <dl class="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
                        <div>
                            <dt class="text-xs text-ink-500">Lama periode</dt>
                            <dd class="font-medium">{{ periodLength }} hari</dd>
                        </div>
                        <div>
                            <dt class="text-xs text-ink-500">Cakupan</dt>
                            <dd class="font-medium">{{ scopeLabel }}</dd>
                        </div>
                        <div>
                            <dt class="text-xs text-ink-500">Dibandingkan dengan</dt>
                            <dd class="font-medium">{{ comparedPeriod ? formatPeriod(comparedPeriod.from, comparedPeriod.to) : 'Tidak ada' }}</dd>
                        </div>
                        <div>
                            <dt class="text-xs text-ink-500">Dibuat oleh</dt>
                            <dd class="font-medium">{{ authStore.currentUser?.name }}</dd>
                        </div>
                    </dl>
                    <p v-if="period.to === todayInJakarta()" class="mt-3 text-xs text-ink-500">
                        Hari ini belum selesai, jadi angka tanggal {{ dayjs(period.to).format('D MMMM') }} masih bisa bertambah.
                    </p>
                </section>

                <section class="mt-8 break-inside-avoid" aria-labelledby="summary-heading">
                    <h2 id="summary-heading" class="text-xs font-semibold tracking-wider text-ink-500 uppercase">Ringkasan</h2>
                    <dl class="mt-3 grid grid-cols-2 gap-3" :class="figures.length > 2 ? 'sm:grid-cols-4 print:grid-cols-4' : ''">
                        <div v-for="figure in figures" :key="figure.label" class="flex flex-col rounded-xl border border-ink-200 p-4">
                            <dt class="text-xs text-ink-500">{{ figure.label }}</dt>
                            <dd class="order-first font-display text-2xl font-semibold tracking-tight tabular-nums">
                                {{ formatNumber(figure.value) }}
                            </dd>
                            <dd v-if="figure.change" class="mt-2 flex items-start gap-1 text-xs text-ink-600">
                                <component :is="figure.change.icon" class="mt-px size-3.5 shrink-0" aria-hidden="true" />
                                {{ figure.change.text }}
                            </dd>
                        </div>
                    </dl>
                </section>

                <section class="mt-8 break-inside-avoid" aria-labelledby="highlights-heading">
                    <h2 id="highlights-heading" class="text-xs font-semibold tracking-wider text-ink-500 uppercase">Sorotan</h2>
                    <dl class="mt-3 divide-y divide-ink-200 border-y border-ink-200 text-sm">
                        <div v-for="row in highlights" :key="row.label" class="flex flex-wrap justify-between gap-x-6 gap-y-1 py-2.5">
                            <dt class="text-ink-600">{{ row.label }}</dt>
                            <dd class="font-medium text-ink-900">{{ row.value }}</dd>
                        </div>
                    </dl>
                </section>

                <section v-if="insights" class="mt-8 break-inside-avoid" aria-labelledby="insights-heading">
                    <h2 id="insights-heading" class="text-xs font-semibold tracking-wider text-ink-500 uppercase">Pencarian dan aplikasi</h2>
                    <dl class="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 print:grid-cols-4">
                        <div v-for="figure in appFigures" :key="figure.label" class="flex flex-col rounded-xl border border-ink-200 p-4">
                            <dt class="text-xs text-ink-500">{{ figure.label }}</dt>
                            <dd class="order-first font-display text-2xl font-semibold tracking-tight tabular-nums">
                                {{ formatNumber(figure.value) }}
                            </dd>
                            <dd v-if="figure.change" class="mt-2 flex items-start gap-1 text-xs text-ink-600">
                                <component :is="figure.change.icon" class="mt-px size-3.5 shrink-0" aria-hidden="true" />
                                {{ figure.change.text }}
                            </dd>
                        </div>
                    </dl>
                    <div class="mt-3 grid gap-3 sm:grid-cols-2 print:grid-cols-2">
                        <div class="rounded-xl border border-ink-200 px-4 pt-3 pb-1">
                            <h3 class="text-sm font-semibold">10 kata kunci paling banyak dicari</h3>
                            <KeywordRankList :items="insights.keywords" empty-text="Belum ada pencarian pada periode ini." />
                        </div>
                        <div class="rounded-xl border border-ink-200 px-4 pt-3 pb-1">
                            <h3 class="text-sm font-semibold">Dicari, tetapi belum ada situsnya</h3>
                            <KeywordRankList
                                :items="insights.unmatched_keywords"
                                value-key="unmatched_searches"
                                bar-class="text-ink-400"
                                empty-text="Semua pencarian menemukan situs carikan.id."
                            />
                        </div>
                    </div>
                </section>

                <section v-if="hasChart" class="mt-8 break-inside-avoid" aria-labelledby="chart-heading">
                    <h2 id="chart-heading" class="text-xs font-semibold tracking-wider text-ink-500 uppercase">Grafik harian</h2>
                    <div class="mt-3 rounded-xl border border-ink-200 px-2 pt-2">
                        <DailyStatisticsChart
                            :items="daily.items"
                            :show-visitors="canViewAll"
                            tone="light"
                            is-static
                            @rendered="onChartRendered"
                        />
                    </div>
                </section>

                <section class="mt-8" aria-labelledby="daily-heading">
                    <h2 id="daily-heading" class="text-xs font-semibold tracking-wider text-ink-500 uppercase">Rekap per tanggal</h2>
                    <table class="mt-3 w-full text-left text-sm">
                        <thead class="border-y border-ink-300 bg-ink-100 text-xs text-ink-600">
                            <tr>
                                <th scope="col" class="px-3 py-2 font-medium">Tanggal</th>
                                <template v-if="canViewAll">
                                    <th scope="col" class="px-3 py-2 text-right font-medium">Pengunjung</th>
                                    <th scope="col" class="px-3 py-2 text-right font-medium">Kunjungan</th>
                                </template>
                                <th scope="col" class="px-3 py-2 text-right font-medium">Klik ke situs</th>
                                <th scope="col" class="px-3 py-2 text-right font-medium">Pengunjung yang mengklik</th>
                                <th v-if="canViewAll" scope="col" class="px-3 py-2 text-right font-medium">Pencarian</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-ink-200">
                            <tr v-for="item in daily.items" :key="item.date" class="break-inside-avoid">
                                <td class="px-3 py-1.5">{{ formatDay(item.date) }}</td>
                                <template v-if="canViewAll">
                                    <td class="px-3 py-1.5 text-right font-mono tabular-nums">{{ formatNumber(item.visitors) }}</td>
                                    <td class="px-3 py-1.5 text-right font-mono tabular-nums">{{ formatNumber(item.visits) }}</td>
                                </template>
                                <td class="px-3 py-1.5 text-right font-mono font-semibold tabular-nums">{{ formatNumber(item.clicks) }}</td>
                                <td class="px-3 py-1.5 text-right font-mono tabular-nums">{{ formatNumber(item.unique_clicks) }}</td>
                                <td v-if="canViewAll" class="px-3 py-1.5 text-right font-mono tabular-nums">{{ formatNumber(item.searches) }}</td>
                            </tr>
                        </tbody>
                        <!-- Bukan tfoot: Chrome mengulang tfoot di setiap halaman cetak sehingga total tampil berkali-kali. -->
                        <tbody class="border-y-2 border-ink-900 font-semibold">
                            <tr class="break-inside-avoid">
                                <td class="px-3 py-2">Total periode</td>
                                <template v-if="canViewAll">
                                    <td class="px-3 py-2 text-right font-mono tabular-nums">{{ formatNumber(summary.visitors.unique) }}</td>
                                    <td class="px-3 py-2 text-right font-mono tabular-nums">{{ formatNumber(summary.visitors.visits) }}</td>
                                </template>
                                <td class="px-3 py-2 text-right font-mono tabular-nums">{{ formatNumber(summary.clicks.total) }}</td>
                                <td class="px-3 py-2 text-right font-mono tabular-nums">{{ formatNumber(summary.clicks.unique) }}</td>
                                <td v-if="canViewAll" class="px-3 py-2 text-right font-mono tabular-nums">{{ formatNumber(insights?.searches.total) }}</td>
                            </tr>
                        </tbody>
                    </table>
                </section>

                <section class="mt-10 break-before-page" aria-labelledby="sites-heading">
                    <h2 id="sites-heading" class="text-xs font-semibold tracking-wider text-ink-500 uppercase">Situs paling banyak diklik</h2>
                    <p class="mt-1 text-xs text-ink-500">
                        <template v-if="sites.length === MAX_REPORT_SITES">{{ MAX_REPORT_SITES }} situs dengan klik terbanyak.</template>
                        <template v-else>Semua situs yang mendapat klik dalam periode ini.</template>
                        Klik semua link di satu situs dijumlahkan; pengunjung yang mengklik beberapa link di situs yang sama dihitung sekali.
                    </p>
                    <table v-if="sites.length > 0" class="mt-3 w-full text-left text-sm">
                        <thead class="border-y border-ink-300 bg-ink-100 text-xs text-ink-600">
                            <tr>
                                <th scope="col" class="w-10 px-3 py-2 text-right font-medium">No.</th>
                                <th scope="col" class="px-3 py-2 font-medium">Situs</th>
                                <th v-if="canViewAll" scope="col" class="px-3 py-2 font-medium">Pengelola</th>
                                <th scope="col" class="px-3 py-2 text-right font-medium">Klik</th>
                                <th scope="col" class="px-3 py-2 text-right font-medium">Pengunjung</th>
                                <th scope="col" class="px-3 py-2 text-right font-medium">Porsi klik</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-ink-200">
                            <tr v-for="(site, index) in sites" :key="`${site.kind}-${site.id}`" class="break-inside-avoid">
                                <td class="px-3 py-2 text-right font-mono text-ink-500 tabular-nums">{{ index + 1 }}</td>
                                <td class="px-3 py-2">
                                    <p class="font-medium">{{ site.name }}</p>
                                    <p class="text-xs break-all text-ink-500">{{ siteSummary(site) }}</p>
                                </td>
                                <td v-if="canViewAll" class="px-3 py-2 text-ink-700">
                                    {{ site.managers.map((manager) => manager.name).join(', ') || '–' }}
                                </td>
                                <td class="px-3 py-2 text-right font-mono font-semibold tabular-nums">{{ formatNumber(site.clicks) }}</td>
                                <td class="px-3 py-2 text-right font-mono tabular-nums">{{ formatNumber(site.unique_clicks) }}</td>
                                <td class="px-3 py-2 text-right font-mono text-ink-600 tabular-nums">
                                    {{ formatPercent((site.clicks / summary.clicks.total) * 100, 1) }}
                                </td>
                            </tr>
                        </tbody>
                    </table>
                    <p v-else class="mt-3 rounded-xl border border-dashed border-ink-300 px-4 py-6 text-center text-sm text-ink-500">
                        Belum ada situs yang diklik dalam periode ini.
                    </p>
                </section>

                <section class="mt-10 break-inside-avoid border-t border-ink-200 pt-4 text-xs leading-relaxed text-ink-500" aria-label="Catatan">
                    <p class="font-semibold text-ink-700">Cara angka dihitung</p>
                    <ul class="mt-1 list-disc space-y-0.5 pl-4">
                        <li v-if="canViewAll">Pengunjung dihitung per browser tanpa data pribadi. Yang datang di beberapa hari dihitung sekali di total periode, sehingga total bisa lebih kecil dari jumlah per hari.</li>
                        <li v-if="canViewAll">Kunjungan adalah jumlah halaman pencarian carikan.id yang dibuka.</li>
                        <li>Klik adalah klik dari hasil pencarian ke situs. Klik berulang ke situs yang sama dalam 10 detik dihitung sekali.</li>
                        <li v-if="canViewAll">Pencarian hanya dihitung untuk halaman pertama hasil. Yang disimpan hanya jumlah per kata kunci per hari, tanpa siapa yang mencari.</li>
                        <li v-if="canViewAll">Pemasangan ke layar utama hanya dilaporkan browser Android. Pengguna aplikasi adalah browser yang membuka carikan.id dari ikon di layar utama atau aplikasi Android, termasuk iPhone; dihitung sekali per browser dalam periode.</li>
                        <li>Hari dihitung menurut jam Indonesia bagian barat (WIB). Bot mesin pencari umumnya tidak ikut terhitung.</li>
                    </ul>
                </section>
            </article>
        </main>
    </div>
</template>

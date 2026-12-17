<script setup>
import { computed, h, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import dayjs from 'dayjs';
import { FlexRender, tableFeatures, useTable } from '@tanstack/vue-table';
import { BarChart3, CalendarDays, CalendarRange, CircleAlert, Download, FileText, Globe, Search, Smartphone } from 'lucide-vue-next';
import AppButton from '@/components/AppButton.vue';
import AppPagination from '@/components/AppPagination.vue';
import DailyStatisticsChart from '@/components/DailyStatisticsChart.vue';
import DomainAvatar from '@/components/DomainAvatar.vue';
import EmptyState from '@/components/EmptyState.vue';
import GoldButton from '@/components/GoldButton.vue';
import KeywordRankList from '@/components/KeywordRankList.vue';
import { useToast } from '@/composables/useToast';
import http from '@/lib/http';
import { getErrorMessage } from '@/lib/apiErrors';
import {
    PRESET_RANGES,
    buildKeywordSheetRows,
    buildRecapSheetRows,
    customPeriodError,
    dayCount,
    formatPeriod,
    periodFromQuery,
    periodToParams,
    recapFileName,
    sumOf,
    todayInJakarta,
} from '@/lib/statisticsReport';

const PER_PAGE = 20;

const SITE_COLUMN_CLASSES = {
    rank: 'w-14 text-right',
    site: '',
    owner: 'hidden w-56 lg:table-cell',
    clicks: 'w-24 text-right',
    uniqueClicks: 'hidden w-36 text-right sm:table-cell',
};

const DAY_COLUMN_CLASSES = {
    date: '',
    visitors: 'w-28 text-right',
    visits: 'hidden w-28 text-right sm:table-cell',
    clicks: 'w-24 text-right',
    uniqueClicks: 'hidden w-52 text-right md:table-cell',
    searches: 'hidden w-28 text-right lg:table-cell',
};

// Lebar kolom berkas Excel (dalam jumlah karakter), urut sama dengan buildRecapSheetRows / buildKeywordSheetRows.
const SHEET_COLUMN_WIDTHS = [14, 10, 12, 12, 14, 24, 12, 14, 24, 18];
const KEYWORD_SHEET_COLUMN_WIDTHS = [10, 40, 10, 22];

const route = useRoute();
const router = useRouter();
const toast = useToast();

const period = ref(periodFromQuery(route.query));
const summary = ref(null);
const daily = ref(null);
const insights = ref(null);
const isInsightsLoading = ref(false);
const domains = ref([]);
const pagination = ref({ page: 1, per_page: PER_PAGE, total: 0, last_page: 1 });
const isLoading = ref(true);
const isSitesLoading = ref(false);
const isDownloading = ref(false);
const errorMessage = ref('');
let latestRequestId = 0;
let latestSitesRequestId = 0;
let latestInsightsRequestId = 0;

const today = todayInJakarta();
const isCustomOpen = ref(period.value.range === 'custom');
const customForm = reactive({
    from: period.value.from ?? dayjs(today).subtract(6, 'day').format('YYYY-MM-DD'),
    to: period.value.to ?? today,
});
const customError = ref('');

const canViewAll = computed(() => summary.value?.can_view_all === true);
// Laporan PDF dibuka di tab baru dan langsung menampilkan jendela cetak ("cetak=1").
const reportHref = computed(
    () => router.resolve({ name: 'statistics.report', query: { ...periodToParams(period.value), cetak: '1' } }).href,
);
const loadedPeriod = computed(() => summary.value?.period ?? null);
const periodLabel = computed(() => (loadedPeriod.value ? formatPeriod(loadedPeriod.value.from, loadedPeriod.value.to) : ''));
const periodLength = computed(() => (loadedPeriod.value ? dayCount(loadedPeriod.value.from, loadedPeriod.value.to) : 0));
const isSingleDay = computed(() => periodLength.value === 1);

const formatNumber = (value) => Number(value ?? 0).toLocaleString('id-ID');

const figures = computed(() => {
    if (!summary.value) {
        return [];
    }

    const clickFigures = [
        { label: 'Klik ke situs', value: summary.value.clicks.total, hint: 'Semua klik dari hasil pencarian' },
        { label: 'Pengunjung yang mengklik', value: summary.value.clicks.unique, hint: 'Dihitung sekali per pengunjung' },
    ];

    if (!canViewAll.value) {
        return clickFigures;
    }

    return [
        { label: 'Pengunjung', value: summary.value.visitors.unique, hint: 'Browser berbeda yang membuka carikan.id' },
        { label: 'Kunjungan', value: summary.value.visitors.visits, hint: 'Halaman pencarian yang dibuka' },
        ...clickFigures,
    ];
});

const appFigures = computed(() => {
    if (!insights.value) {
        return [];
    }

    const { searches, app } = insights.value;

    return [
        { label: 'Pencarian', icon: Search, value: searches.total, hint: `${formatNumber(searches.keywords)} kata kunci berbeda` },
        { label: 'Unduhan aplikasi', icon: Download, value: app.apk_downloads, hint: 'Tombol unduh APK Android ditekan' },
        { label: 'Dipasang ke layar utama', icon: Smartphone, value: app.app_installs, hint: 'Tercatat di Android (Chrome, Edge, Samsung)' },
        { label: 'Pengguna aplikasi', icon: Smartphone, value: app.app_users, hint: 'Membuka dari ikon di layar utama' },
    ];
});

// Tanggal terbaru di atas: yang paling sering dicari adalah hari ini dan kemarin.
const dailyRows = computed(() => [...(daily.value?.items ?? [])].reverse());

const dayColumns = [
    {
        id: 'date',
        header: 'Tanggal',
        cell: ({ row }) =>
            h(
                'button',
                {
                    type: 'button',
                    class: 'group/day flex cursor-pointer flex-col items-start rounded-md text-left',
                    'aria-label': `Lihat statistik ${dayjs(row.original.date).format('D MMMM YYYY')}`,
                    onClick: () => selectDay(row.original.date),
                },
                [
                    h('span', { class: 'text-sm font-medium text-ink-900 group-hover/day:text-brand-700 group-hover/day:underline' }, dayjs(row.original.date).format('D MMM YYYY')),
                    h('span', { class: 'text-xs text-ink-500' }, row.original.date === today ? 'Hari ini' : dayjs(row.original.date).format('dddd')),
                ],
            ),
    },
    {
        id: 'visitors',
        header: 'Pengunjung',
        cell: ({ row }) => h('span', { class: 'font-mono text-sm text-ink-900 tabular-nums' }, formatNumber(row.original.visitors)),
    },
    {
        id: 'visits',
        header: 'Kunjungan',
        cell: ({ row }) => h('span', { class: 'font-mono text-sm text-ink-600 tabular-nums' }, formatNumber(row.original.visits)),
    },
    {
        id: 'clicks',
        header: 'Klik',
        cell: ({ row }) => h('span', { class: 'font-mono text-sm font-semibold text-ink-900 tabular-nums' }, formatNumber(row.original.clicks)),
    },
    {
        id: 'uniqueClicks',
        header: 'Pengunjung yang mengklik',
        cell: ({ row }) => h('span', { class: 'font-mono text-sm text-ink-600 tabular-nums' }, formatNumber(row.original.unique_clicks)),
    },
    {
        id: 'searches',
        header: 'Pencarian',
        cell: ({ row }) => h('span', { class: 'font-mono text-sm text-ink-600 tabular-nums' }, formatNumber(row.original.searches)),
    },
];

// Member tidak melihat angka keseluruhan carikan.id (pengunjung, pencarian), hanya klik ke situsnya.
const visibleDayColumns = computed(() =>
    canViewAll.value ? dayColumns : dayColumns.filter((column) => !['visitors', 'visits', 'searches'].includes(column.id)),
);

const dayTable = useTable({
    features: tableFeatures({}),
    get columns() {
        return visibleDayColumns.value;
    },
    data: dailyRows,
});

const dayTotals = computed(() => {
    if (!summary.value) {
        return {};
    }

    return {
        date: 'Total periode',
        visitors: formatNumber(summary.value.visitors?.unique),
        visits: formatNumber(summary.value.visitors?.visits ?? sumOf(dailyRows.value, 'visits')),
        clicks: formatNumber(summary.value.clicks.total),
        uniqueClicks: formatNumber(summary.value.clicks.unique),
        searches: formatNumber(insights.value?.searches.total ?? sumOf(dailyRows.value, 'searches')),
    };
});

const siteColumns = [
    {
        id: 'rank',
        header: 'No.',
        // Peringkat lanjut di halaman berikutnya: halaman 2 dimulai dari 21.
        cell: ({ row }) =>
            h(
                'span',
                { class: 'font-mono text-sm text-ink-400 tabular-nums' },
                (pagination.value.page - 1) * pagination.value.per_page + row.index + 1,
            ),
    },
    {
        id: 'site',
        header: 'Situs',
        cell: ({ row }) =>
            h('div', { class: 'flex min-w-0 items-center gap-3' }, [
                h(DomainAvatar, { logoUrl: row.original.top_link?.logo_url ?? null, name: row.original.name }),
                h('div', { class: 'min-w-0' }, [
                    h('p', { class: 'flex min-w-0 items-center gap-2' }, [
                        h('span', { class: 'truncate font-medium text-ink-900' }, row.original.name),
                        row.original.kind === 'link'
                            ? h('span', { class: 'shrink-0 rounded-full bg-ink-100 px-2 py-0.5 text-xs text-ink-600' }, 'Belum masuk situs')
                            : null,
                    ]),
                    h('p', { class: 'truncate text-xs text-ink-500' }, siteSummary(row.original)),
                    canViewAll.value && row.original.managers.length > 0
                        ? h('p', { class: 'mt-0.5 truncate text-xs text-ink-500 lg:hidden' }, `Dikelola ${managerNames(row.original.managers)}`)
                        : null,
                ]),
            ]),
    },
    {
        id: 'owner',
        header: 'Pengelola',
        cell: ({ row }) =>
            row.original.managers.length === 0
                ? h('p', { class: 'text-sm text-ink-400' }, 'Belum ada member')
                : h('div', { class: 'min-w-0' }, [
                      h('p', { class: 'truncate text-sm text-ink-800' }, managerNames(row.original.managers)),
                      row.original.managers.length === 1
                          ? h('p', { class: 'truncate font-mono text-xs text-ink-500' }, row.original.managers[0].email)
                          : null,
                  ]),
    },
    {
        id: 'clicks',
        header: 'Klik',
        cell: ({ row }) => h('span', { class: 'font-mono text-sm font-semibold text-ink-900 tabular-nums' }, formatNumber(row.original.clicks)),
    },
    {
        id: 'uniqueClicks',
        header: 'Pengunjung',
        cell: ({ row }) => h('span', { class: 'font-mono text-sm text-ink-600 tabular-nums' }, formatNumber(row.original.unique_clicks)),
    },
];

// "Indrabet" berisi beberapa link: jumlahnya dan link yang paling banyak diklik. Link tanpa situs: alamatnya.
function siteSummary(site) {
    if (site.kind === 'link' && site.links === 1) {
        return site.top_link?.host ?? '';
    }

    const linkCount = `${formatNumber(site.links)} link`;

    return site.top_link && site.top_link.clicks > 0 ? `${linkCount} · terbanyak ${site.top_link.host}` : linkCount;
}

function managerNames(managers) {
    const names = managers.slice(0, 2).map((manager) => manager.name).join(', ');

    return managers.length > 2 ? `${names} +${managers.length - 2}` : names;
}

// Kolom pemilik hanya berarti bagi superadmin yang melihat situs semua member.
const visibleSiteColumns = computed(() => (canViewAll.value ? siteColumns : siteColumns.filter((column) => column.id !== 'owner')));

const siteTable = useTable({
    features: tableFeatures({}),
    get columns() {
        return visibleSiteColumns.value;
    },
    data: domains,
});

function applySummary(data) {
    const { items, pagination: nextPagination, ...rest } = data;
    summary.value = rest;
    domains.value = items;
    pagination.value = nextPagination;
}

async function loadStatistics() {
    const requestId = ++latestRequestId;
    const params = periodToParams(period.value);
    isLoading.value = true;
    errorMessage.value = '';

    try {
        const [summaryResponse, dailyResponse] = await Promise.all([
            http.get('/statistics', { params: { ...params, page: 1, per_page: PER_PAGE } }),
            http.get('/statistics/daily-recaps', { params }),
        ]);

        // Jawaban dari periode sebelumnya yang datang terlambat diabaikan.
        if (requestId !== latestRequestId) {
            return;
        }

        applySummary(summaryResponse.data.data);
        daily.value = dailyResponse.data.data;

        if (canViewAll.value) {
            loadInsights(params);
        } else {
            insights.value = null;
        }
    } catch (error) {
        if (requestId === latestRequestId) {
            errorMessage.value = getErrorMessage(error);
        }
    } finally {
        if (requestId === latestRequestId) {
            isLoading.value = false;
        }
    }
}

// Dimuat terpisah setelah ringkasan supaya angka utama tidak menunggu; hanya superadmin yang berhak.
async function loadInsights(params) {
    const requestId = ++latestInsightsRequestId;
    isInsightsLoading.value = true;

    try {
        const response = await http.get('/statistics/insights', { params });

        if (requestId === latestInsightsRequestId) {
            insights.value = response.data.data;
        }
    } catch (error) {
        if (requestId === latestInsightsRequestId) {
            toast.error('Statistik pencarian gagal dimuat', getErrorMessage(error));
        }
    } finally {
        if (requestId === latestInsightsRequestId) {
            isInsightsLoading.value = false;
        }
    }
}

// Pindah halaman tabel situs tidak perlu memuat ulang grafik dan rekap harian.
async function loadSitePage(page) {
    const requestId = ++latestSitesRequestId;
    isSitesLoading.value = true;

    try {
        const response = await http.get('/statistics', { params: { ...periodToParams(period.value), page, per_page: PER_PAGE } });

        if (requestId === latestSitesRequestId) {
            applySummary(response.data.data);
        }
    } catch (error) {
        if (requestId === latestSitesRequestId) {
            toast.error('Halaman gagal dimuat', getErrorMessage(error));
        }
    } finally {
        if (requestId === latestSitesRequestId) {
            isSitesLoading.value = false;
        }
    }
}

function selectPreset(range) {
    isCustomOpen.value = false;
    customError.value = '';
    period.value = { range };
}

function applyCustomPeriod() {
    customError.value = customPeriodError(customForm.from, customForm.to, today);

    if (!customError.value) {
        period.value = { range: 'custom', from: customForm.from, to: customForm.to };
    }
}

function selectDay(date) {
    customForm.from = date;
    customForm.to = date;
    isCustomOpen.value = true;
    customError.value = '';
    period.value = { range: 'custom', from: date, to: date };
    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

async function downloadRecap() {
    if (!summary.value || !daily.value) {
        return;
    }

    isDownloading.value = true;

    try {
        // SheetJS cukup besar, jadi baru dimuat saat rekap benar-benar diunduh.
        const XLSX = await import('xlsx');
        const rows = buildRecapSheetRows({
            period: daily.value.period,
            items: daily.value.items,
            summary: summary.value,
            insights: insights.value,
            canViewAll: canViewAll.value,
        });
        const sheet = XLSX.utils.aoa_to_sheet(rows, { cellDates: true, dateNF: 'dd/mm/yyyy' });

        for (const cell of Object.values(sheet)) {
            if (cell?.t === 'n') {
                cell.z = '#,##0';
            }
        }

        sheet['!cols'] = (canViewAll.value ? SHEET_COLUMN_WIDTHS : [14, 10, 14, 24]).map((width) => ({ wch: width }));
        const book = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(book, sheet, 'Rekap harian');

        if (insights.value) {
            const keywordSheet = XLSX.utils.aoa_to_sheet(buildKeywordSheetRows({ period: daily.value.period, insights: insights.value }));
            keywordSheet['!cols'] = KEYWORD_SHEET_COLUMN_WIDTHS.map((width) => ({ wch: width }));
            XLSX.utils.book_append_sheet(book, keywordSheet, 'Kata kunci');
        }

        const fileName = recapFileName(daily.value.period);
        XLSX.writeFile(book, fileName);
        toast.success('Rekap diunduh', fileName);
    } catch {
        toast.error('Rekap gagal diunduh', 'Muat ulang halaman lalu coba lagi.');
    } finally {
        isDownloading.value = false;
    }
}

// Periode disimpan di alamat halaman supaya laporan yang sama bisa dibuka lagi atau dibagikan.
watch(period, (nextPeriod) => {
    router.replace({ query: periodToParams(nextPeriod) });
    loadStatistics();
});

onMounted(loadStatistics);
</script>

<template>
    <div>
        <section class="relative isolate overflow-hidden bg-hero" aria-labelledby="statistics-heading">
            <div class="pointer-events-none absolute inset-0 -z-10 bg-grid-fade" aria-hidden="true" />
            <div class="mx-auto max-w-6xl px-4 pt-10 pb-10 sm:px-6 sm:pt-14 sm:pb-12">
                <div class="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
                    <div class="min-w-0">
                        <h1 id="statistics-heading" class="font-display text-3xl font-semibold tracking-tight text-ink-50 sm:text-4xl">
                            Statistik
                        </h1>
                        <p class="mt-2 max-w-2xl text-ink-400">
                            <template v-if="!summary">Memuat statistik…</template>
                            <template v-else-if="canViewAll">Pengunjung carikan.id dan klik ke setiap situs dari hasil pencarian.</template>
                            <template v-else>Klik ke situs Anda dari hasil pencarian carikan.id.</template>
                        </p>
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                        <a
                            :href="reportHref"
                            target="_blank"
                            rel="noopener"
                            class="inline-flex h-9 items-center gap-2 rounded-full border border-white/20 px-4 font-display text-sm font-semibold text-ink-100 transition-colors hover:bg-white/10"
                        >
                            <FileText class="size-4" aria-hidden="true" />
                            Laporan PDF
                        </a>
                        <GoldButton
                            type="button"
                            size="sm"
                            :is-loading="isDownloading"
                            :is-disabled="isLoading || !daily || Boolean(errorMessage)"
                            @click="downloadRecap"
                        >
                            <Download v-if="!isDownloading" class="size-4" aria-hidden="true" />
                            Unduh rekap Excel
                        </GoldButton>
                    </div>
                </div>

                <div class="mt-7 flex flex-wrap items-center gap-2">
                    <div
                        class="flex max-w-full overflow-x-auto rounded-full border border-white/15 bg-white/5 p-1 scrollbar-none"
                        role="group"
                        aria-label="Rentang waktu"
                    >
                        <button
                            v-for="option in PRESET_RANGES"
                            :key="option.value"
                            type="button"
                            class="h-9 shrink-0 cursor-pointer rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors"
                            :class="period.range === option.value ? 'bg-brand-400 text-ink-950' : 'text-ink-300 hover:bg-white/10'"
                            :aria-pressed="period.range === option.value"
                            @click="selectPreset(option.value)"
                        >
                            {{ option.label }}
                        </button>
                        <button
                            type="button"
                            class="flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors"
                            :class="period.range === 'custom' ? 'bg-brand-400 text-ink-950' : 'text-ink-300 hover:bg-white/10'"
                            :aria-pressed="period.range === 'custom'"
                            :aria-expanded="isCustomOpen"
                            aria-controls="custom-period"
                            @click="isCustomOpen = !isCustomOpen"
                        >
                            <CalendarRange class="size-4" aria-hidden="true" />
                            Pilih tanggal
                        </button>
                    </div>
                </div>

                <form
                    v-if="isCustomOpen"
                    id="custom-period"
                    class="mt-3 flex animate-slide-up flex-wrap items-end gap-3 rounded-2xl border border-white/10 bg-white/5 p-4"
                    novalidate
                    @submit.prevent="applyCustomPeriod"
                >
                    <label class="flex flex-col gap-1.5 text-xs font-medium text-ink-400">
                        Dari tanggal
                        <input
                            v-model="customForm.from"
                            type="date"
                            :max="today"
                            class="h-10 rounded-lg border border-white/15 bg-ink-900 px-3 font-mono text-sm text-ink-50 scheme-dark"
                            :aria-invalid="Boolean(customError)"
                            aria-describedby="custom-period-error"
                        >
                    </label>
                    <label class="flex flex-col gap-1.5 text-xs font-medium text-ink-400">
                        Sampai tanggal
                        <input
                            v-model="customForm.to"
                            type="date"
                            :min="customForm.from"
                            :max="today"
                            class="h-10 rounded-lg border border-white/15 bg-ink-900 px-3 font-mono text-sm text-ink-50 scheme-dark"
                            :aria-invalid="Boolean(customError)"
                            aria-describedby="custom-period-error"
                        >
                    </label>
                    <GoldButton type="submit" size="sm">Tampilkan</GoldButton>
                    <p
                        id="custom-period-error"
                        class="w-full text-sm text-danger-300"
                        :class="{ hidden: !customError }"
                        role="alert"
                    >
                        {{ customError }}
                    </p>
                </form>

                <div v-if="errorMessage" class="mt-8 rounded-3xl border border-white/10 bg-white/5">
                    <EmptyState :icon="CircleAlert" title="Statistik gagal dimuat" :description="errorMessage">
                        <AppButton variant="secondary" @click="loadStatistics">Muat ulang</AppButton>
                    </EmptyState>
                </div>

                <template v-else>
                    <p class="mt-9 flex flex-wrap items-center gap-x-2 font-mono text-xs tracking-wider text-ink-500 uppercase" aria-live="polite">
                        <template v-if="loadedPeriod">
                            <span class="text-ink-300">{{ periodLabel }}</span>
                            <span aria-hidden="true">·</span>
                            <span>{{ periodLength }} hari</span>
                        </template>
                        <span v-else>&nbsp;</span>
                    </p>

                    <dl
                        class="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-white/10 bg-white/10 transition-opacity"
                        :class="[figures.length > 2 ? 'lg:grid-cols-4' : '', { 'opacity-60': isLoading && summary }]"
                        :aria-busy="isLoading"
                    >
                        <template v-if="summary">
                            <div v-for="figure in figures" :key="figure.label" class="flex flex-col bg-ink-950 p-5 sm:p-6">
                                <dt class="text-sm text-ink-400">{{ figure.label }}</dt>
                                <dd class="order-first font-display text-3xl font-semibold tracking-tight text-ink-50 tabular-nums sm:text-4xl">
                                    {{ formatNumber(figure.value) }}
                                </dd>
                                <dd class="mt-1 text-xs text-ink-500">{{ figure.hint }}</dd>
                            </div>
                        </template>
                        <template v-else>
                            <div v-for="placeholder in 4" :key="placeholder" class="h-32 animate-pulse bg-ink-900" />
                        </template>
                    </dl>

                    <div
                        v-if="!isSingleDay"
                        class="mt-4 rounded-2xl border border-white/10 bg-white/5 px-2 pt-3 pb-1 transition-opacity sm:px-4"
                        :class="{ 'opacity-60': isLoading && daily }"
                    >
                        <DailyStatisticsChart v-if="daily" :items="daily.items" :show-visitors="daily.can_view_all" />
                        <div v-else class="h-72 animate-pulse rounded-xl bg-white/5" />
                    </div>
                </template>
            </div>
        </section>

        <div v-if="!errorMessage" class="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
            <section v-if="canViewAll" class="mb-12" aria-labelledby="insights-heading">
                <div class="flex flex-wrap items-end justify-between gap-2">
                    <h2 id="insights-heading" class="flex items-center gap-2 font-display text-lg font-semibold text-ink-900">
                        <Search class="size-5 text-brand-600" aria-hidden="true" />
                        Pencarian dan aplikasi
                    </h2>
                    <p v-if="loadedPeriod" class="text-sm text-ink-500">{{ periodLabel }}</p>
                </div>

                <dl
                    class="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-3xl border border-ink-200/70 bg-ink-200/70 shadow-card transition-opacity lg:grid-cols-4"
                    :class="{ 'opacity-60': isInsightsLoading && insights }"
                    :aria-busy="isInsightsLoading"
                >
                    <template v-if="insights">
                        <div v-for="figure in appFigures" :key="figure.label" class="flex flex-col bg-surface p-5">
                            <dt class="flex items-center gap-1.5 text-sm text-ink-600">
                                <component :is="figure.icon" class="size-3.5 text-ink-400" aria-hidden="true" />
                                {{ figure.label }}
                            </dt>
                            <dd class="order-first font-display text-2xl font-semibold tracking-tight text-ink-900 tabular-nums sm:text-3xl">
                                {{ formatNumber(figure.value) }}
                            </dd>
                            <dd class="mt-1 text-xs text-ink-500">{{ figure.hint }}</dd>
                        </div>
                    </template>
                    <template v-else>
                        <div v-for="placeholder in 4" :key="placeholder" class="h-28 animate-pulse bg-surface" />
                    </template>
                </dl>

                <div class="mt-4 grid gap-4 md:grid-cols-2">
                    <div class="rounded-3xl border border-ink-200/70 bg-surface px-5 pt-4 pb-2 shadow-card">
                        <h3 class="font-display text-base font-semibold text-ink-900">10 kata kunci paling banyak dicari</h3>
                        <p class="text-xs text-ink-500">Huruf besar-kecil dan spasi berlebih dianggap sama.</p>
                        <KeywordRankList
                            v-if="insights"
                            class="mt-2"
                            :items="insights.keywords"
                            empty-text="Belum ada pencarian pada periode ini."
                        />
                        <div v-else class="my-4 h-64 animate-pulse rounded-2xl bg-ink-100" />
                    </div>
                    <div class="rounded-3xl border border-ink-200/70 bg-surface px-5 pt-4 pb-2 shadow-card">
                        <h3 class="font-display text-base font-semibold text-ink-900">Dicari, tetapi belum ada situsnya</h3>
                        <p class="text-xs text-ink-500">Kata kunci yang tidak menemukan situs carikan.id: peluang situs baru.</p>
                        <KeywordRankList
                            v-if="insights"
                            class="mt-2"
                            :items="insights.unmatched_keywords"
                            value-key="unmatched_searches"
                            bar-class="text-ink-400"
                            empty-text="Semua pencarian menemukan situs carikan.id."
                        />
                        <div v-else class="my-4 h-64 animate-pulse rounded-2xl bg-ink-100" />
                    </div>
                </div>
            </section>

            <div class="flex flex-wrap items-end justify-between gap-2">
                <h2 class="flex items-center gap-2 font-display text-lg font-semibold text-ink-900">
                    <CalendarDays class="size-5 text-brand-600" aria-hidden="true" />
                    Rekap per tanggal
                </h2>
                <p class="text-sm text-ink-500">Pilih tanggal untuk melihat klik per situs pada hari itu.</p>
            </div>

            <div
                v-if="daily"
                class="mt-4 max-h-128 overflow-y-auto rounded-3xl border border-ink-200/70 bg-surface shadow-card transition-opacity"
                :class="{ 'opacity-60': isLoading }"
                :aria-busy="isLoading"
            >
                <table class="w-full table-fixed text-left">
                    <thead class="sticky top-0 z-10 border-b border-ink-200/70 bg-surface text-xs tracking-wider text-ink-400 uppercase">
                        <tr v-for="headerGroup in dayTable.getHeaderGroups()" :key="headerGroup.id">
                            <th
                                v-for="header in headerGroup.headers"
                                :key="header.id"
                                scope="col"
                                class="px-5 py-3.5 font-medium"
                                :class="DAY_COLUMN_CLASSES[header.column.id]"
                            >
                                <FlexRender v-if="!header.isPlaceholder" :header="header" />
                            </th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-ink-200/70">
                        <tr
                            v-for="row in dayTable.getRowModel().rows"
                            :key="row.id"
                            class="transition-colors hover:bg-ink-50"
                        >
                            <td
                                v-for="cell in row.getAllCells()"
                                :key="cell.id"
                                class="px-5 py-3 align-middle"
                                :class="DAY_COLUMN_CLASSES[cell.column.id]"
                            >
                                <FlexRender :cell="cell" />
                            </td>
                        </tr>
                    </tbody>
                    <tfoot class="sticky bottom-0 border-t border-ink-200 bg-ink-50">
                        <tr>
                            <td
                                v-for="column in visibleDayColumns"
                                :key="column.id"
                                class="px-5 py-3.5 font-mono text-sm font-semibold text-ink-900 tabular-nums"
                                :class="[DAY_COLUMN_CLASSES[column.id], column.id === 'date' ? 'font-sans' : '']"
                            >
                                {{ dayTotals[column.id] }}
                            </td>
                        </tr>
                    </tfoot>
                </table>
            </div>
            <div v-else class="mt-4 h-64 animate-pulse rounded-3xl bg-ink-100" />

            <div class="mt-12 flex flex-wrap items-end justify-between gap-2">
                <h2 class="flex items-center gap-2 font-display text-lg font-semibold text-ink-900">
                    <BarChart3 class="size-5 text-brand-600" aria-hidden="true" />
                    Situs paling banyak diklik
                </h2>
                <p v-if="loadedPeriod" class="text-sm text-ink-500">Klik semua link di satu situs dijumlahkan · {{ PER_PAGE }} per halaman · {{ periodLabel }}</p>
            </div>

            <div v-if="summary && domains.length === 0" class="mt-4 rounded-3xl border border-dashed border-ink-300 bg-surface/60">
                <EmptyState :icon="Globe" title="Belum ada situs" description="Klik akan tercatat setelah link ditambahkan dan muncul di hasil pencarian." />
            </div>

            <div
                v-else-if="summary"
                class="mt-4 overflow-hidden rounded-3xl border border-ink-200/70 bg-surface shadow-card transition-opacity"
                :class="{ 'opacity-60': isLoading || isSitesLoading }"
                :aria-busy="isLoading || isSitesLoading"
            >
                <table class="w-full table-fixed text-left">
                    <thead class="border-b border-ink-200/70 text-xs tracking-wider text-ink-400 uppercase">
                        <tr v-for="headerGroup in siteTable.getHeaderGroups()" :key="headerGroup.id">
                            <th
                                v-for="header in headerGroup.headers"
                                :key="header.id"
                                scope="col"
                                class="px-5 py-3.5 font-medium"
                                :class="SITE_COLUMN_CLASSES[header.column.id]"
                            >
                                <FlexRender v-if="!header.isPlaceholder" :header="header" />
                            </th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-ink-200/70">
                        <tr v-for="row in siteTable.getRowModel().rows" :key="`${row.original.kind}-${row.original.id}`">
                            <td
                                v-for="cell in row.getAllCells()"
                                :key="cell.id"
                                class="px-5 py-4 align-middle"
                                :class="SITE_COLUMN_CLASSES[cell.column.id]"
                            >
                                <FlexRender :cell="cell" />
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <div v-else class="mt-4 h-64 animate-pulse rounded-3xl bg-ink-100" />

            <div v-if="pagination.last_page > 1" class="mt-8">
                <AppPagination
                    :page="pagination.page"
                    :total="pagination.total"
                    :per-page="pagination.per_page"
                    @update:page="loadSitePage"
                />
            </div>

            <p class="mt-6 text-xs text-ink-400">
                Pengunjung dihitung per browser tanpa data pribadi, sehingga yang datang di beberapa hari dihitung sekali di total periode.
                Bot mesin pencari umumnya tidak ikut terhitung.
                <template v-if="canViewAll">
                    Pencarian hanya dihitung untuk halaman pertama hasil. Pemasangan ke layar utama hanya dilaporkan browser Android;
                    pengguna iPhone terhitung sebagai pengguna aplikasi saat membuka carikan.id dari ikonnya.
                </template>
            </p>
        </div>
    </div>
</template>

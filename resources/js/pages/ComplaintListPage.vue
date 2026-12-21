<script setup>
import { computed, h, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import dayjs from 'dayjs';
import { FlexRender, tableFeatures, useTable } from '@tanstack/vue-table';
import { Check, CircleAlert, ExternalLink, Flag, FolderOpen, Globe, RefreshCw, Search, SearchX, Send, X } from 'lucide-vue-next';
import AppBadge from '@/components/AppBadge.vue';
import AppButton from '@/components/AppButton.vue';
import AppPagination from '@/components/AppPagination.vue';
import EmptyState from '@/components/EmptyState.vue';
import SiteAddress from '@/components/SiteAddress.vue';
import SitePicker from '@/components/SitePicker.vue';
import TelegramSettingDialog from '@/components/TelegramSettingDialog.vue';
import http from '@/lib/http';
import { getErrorMessage } from '@/lib/apiErrors';
import {
    COMPLAINT_SITE_URL,
    SUMMARY_FILTERS,
    automaticCheckNoticeOf,
    complaintDisplayOf,
    nawalaDisplayOf,
} from '@/lib/complaints';
import { debounce } from '@/lib/debounce';
import { addressKeyOf } from '@/lib/siteAddress';
import { useToast } from '@/composables/useToast';

const PER_PAGE = 25;
const SEARCH_DELAY_MS = 300;

// Kolom status tampil mulai layar sedang dan kolom aksi mulai layar xl; di bawah itu keduanya
// pindah ke dalam kolom "Link" supaya tabel tidak melebar keluar layar.
const COLUMN_CLASSES = {
    link: '',
    nawala: 'hidden w-44 md:table-cell',
    complaint: 'hidden w-52 md:table-cell',
    actions: 'hidden w-104 xl:table-cell',
};

const ACTION_BUTTON_CLASS =
    'inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-sm font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-60';
const IDLE_ACTION_CLASS = 'border-ink-200 bg-surface text-ink-700 hover:bg-ink-100';

const toast = useToast();
const domains = ref([]);
const summary = ref(null);
const automaticCheck = ref(null);
const isTelegramDialogOpen = ref(false);
const pagination = ref({ page: 1, per_page: PER_PAGE, total: 0, last_page: 1 });
const isLoading = ref(true);
const hasLoadedOnce = ref(false);
const errorMessage = ref('');
const searchText = ref('');
const activeKeyword = ref('');
const siteFilter = ref(null);
const statusFilter = ref(null);
// Link yang hasil ceknya sedang disimpan; tombol barisnya dikunci sampai selesai.
const markingId = ref(null);
let latestRequestId = 0;

// Kosong bila belum pernah dicek: lencananya sudah mengatakan itu.
function checkedLabel(checkedAt) {
    return checkedAt ? dayjs(checkedAt).fromNow() : '';
}

const automaticCheckNotice = computed(() =>
    automaticCheck.value ? automaticCheckNoticeOf(automaticCheck.value, checkedLabel) : null,
);

// Tanpa nama pengecek berarti hasilnya dari pengecekan otomatis.
function complaintCheckedLabel(domain) {
    if (!domain.complaint_checked_at) {
        return '';
    }

    const checkedText = checkedLabel(domain.complaint_checked_at);

    return domain.complaint_checked_by ? `${checkedText} oleh ${domain.complaint_checked_by.name}` : `Otomatis, ${checkedText}`;
}

function renderStatus(tone, label, checkedText) {
    return h('div', { class: 'flex min-w-0 flex-col items-start gap-1' }, [
        h(AppBadge, { tone }, () => label),
        checkedText ? h('span', { class: 'text-xs text-ink-500' }, checkedText) : null,
    ]);
}

function renderNawala(domain) {
    const display = nawalaDisplayOf(domain.nawala_status);

    return renderStatus(display.tone, `Nawala: ${display.label}`, checkedLabel(domain.nawala_checked_at));
}

function renderComplaint(domain) {
    const display = complaintDisplayOf(domain.complaint_status);

    return renderStatus(display.tone, `Aduan: ${display.label}`, complaintCheckedLabel(domain));
}

function renderActions(domain) {
    const isMarking = markingId.value === domain.id;
    const address = addressKeyOf(domain.url);

    return [
        h(
            'button',
            {
                type: 'button',
                class: [ACTION_BUTTON_CLASS, IDLE_ACTION_CLASS],
                'aria-label': `Cek ${address} di aduankonten.id`,
                title: 'Salin alamat dan buka aduankonten.id',
                onClick: () => openComplaintSite(domain),
            },
            [h(ExternalLink, { class: 'size-4', 'aria-hidden': 'true' }), 'Cek'],
        ),
        h(
            'button',
            {
                type: 'button',
                class: [
                    ACTION_BUTTON_CLASS,
                    domain.complaint_status === 'reported' ? 'border-danger-300 bg-danger-50 text-danger-700' : IDLE_ACTION_CLASS,
                ],
                disabled: isMarking,
                'aria-pressed': domain.complaint_status === 'reported',
                'aria-label': `Tandai ${address} ada aduan`,
                onClick: () => markComplaint(domain, 'reported'),
            },
            [h(Flag, { class: 'size-4', 'aria-hidden': 'true' }), 'Ada aduan'],
        ),
        h(
            'button',
            {
                type: 'button',
                class: [
                    ACTION_BUTTON_CLASS,
                    domain.complaint_status === 'clear' ? 'border-success-600 bg-success-50 text-success-700' : IDLE_ACTION_CLASS,
                ],
                disabled: isMarking,
                'aria-pressed': domain.complaint_status === 'clear',
                'aria-label': `Tandai ${address} tidak ada aduan`,
                onClick: () => markComplaint(domain, 'clear'),
            },
            [h(Check, { class: 'size-4', 'aria-hidden': 'true' }), 'Tidak ada'],
        ),
    ];
}

const columns = [
    {
        id: 'link',
        header: 'Link',
        cell: ({ row }) =>
            h('div', { class: 'min-w-0' }, [
                h(
                    RouterLink,
                    {
                        to: { name: 'domains.show', params: { id: row.original.id } },
                        class: 'block truncate font-medium text-ink-900 hover:text-brand-700',
                    },
                    () => row.original.title,
                ),
                h('p', { class: 'truncate text-xs' }, h(SiteAddress, { url: row.original.url })),
                row.original.site
                    ? h('p', { class: 'mt-1 flex min-w-0 items-center gap-1 text-xs text-ink-500' }, [
                          h(FolderOpen, { class: 'size-3.5 shrink-0 text-brand-600', 'aria-hidden': 'true' }),
                          h('span', { class: 'truncate' }, row.original.site.name),
                      ])
                    : null,
                h('div', { class: 'mt-3 flex flex-col gap-2 md:hidden' }, [renderNawala(row.original), renderComplaint(row.original)]),
                h('div', { class: 'mt-3 flex flex-wrap gap-2 xl:hidden' }, renderActions(row.original)),
            ]),
    },
    { id: 'nawala', header: 'Nawala', cell: ({ row }) => renderNawala(row.original) },
    { id: 'complaint', header: 'Aduan', cell: ({ row }) => renderComplaint(row.original) },
    {
        id: 'actions',
        header: 'Cek dan tandai',
        cell: ({ row }) => h('div', { class: 'flex items-center gap-2' }, renderActions(row.original)),
    },
];

const table = useTable({ features: tableFeatures({}), columns, data: domains });

async function loadComplaints(page = pagination.value.page) {
    const requestId = ++latestRequestId;
    const keyword = searchText.value.trim();
    isLoading.value = true;
    errorMessage.value = '';

    try {
        const response = await http.get('/domain-complaints', {
            params: {
                page,
                per_page: PER_PAGE,
                q: keyword || undefined,
                site_id: siteFilter.value?.id ?? undefined,
                status: statusFilter.value ?? undefined,
            },
        });

        // Jawaban dari ketikan sebelumnya yang datang terlambat diabaikan.
        if (requestId !== latestRequestId) {
            return;
        }

        domains.value = response.data.data.items;
        pagination.value = response.data.data.pagination;
        summary.value = response.data.data.summary;
        automaticCheck.value = response.data.data.automatic_check;
        activeKeyword.value = keyword;
    } catch (error) {
        if (requestId === latestRequestId) {
            errorMessage.value = getErrorMessage(error);
        }
    } finally {
        if (requestId === latestRequestId) {
            isLoading.value = false;
            hasLoadedOnce.value = true;
        }
    }
}

const searchComplaints = debounce(() => loadComplaints(1), SEARCH_DELAY_MS);

watch(searchText, searchComplaints);
watch(siteFilter, () => loadComplaints(1));
watch(statusFilter, () => loadComplaints(1));
onBeforeUnmount(() => searchComplaints.cancel());

function clearSearch() {
    searchText.value = '';
    searchComplaints.cancel();
    loadComplaints(1);
}

function summaryCountOf(filter) {
    return summary.value ? summary.value[filter.countKey].toLocaleString('id-ID') : '–';
}

function isAlerting(filter) {
    return filter.isAlert && (summary.value?.[filter.countKey] ?? 0) > 0;
}

// Alamat disalin lebih dulu: begitu tab baru terbuka, halaman ini tidak lagi boleh menulis ke papan klip.
async function openComplaintSite(domain) {
    const address = addressKeyOf(domain.url);

    try {
        await navigator.clipboard.writeText(address);
        toast.info(`${address} disalin`, 'Tempel di kolom aduankonten.id. Kalau muncul formulir laporan, jangan dikirim.');
    } catch {
        toast.error('Alamat tidak tersalin', `Salin sendiri alamat ini: ${address}`);
    }

    window.open(COMPLAINT_SITE_URL, '_blank', 'noopener');
}

async function markComplaint(domain, status) {
    markingId.value = domain.id;

    try {
        const response = await http.put(`/domains/${domain.id}/complaint`, { status });
        toast.success(response.data.message);
        // Baris yang tidak lagi cocok dengan saringan ikut hilang, jadi halaman terakhir bisa kosong.
        const isLastItemOnPage = domains.value.length === 1 && pagination.value.page > 1;
        await loadComplaints(statusFilter.value !== null && isLastItemOnPage ? pagination.value.page - 1 : pagination.value.page);
    } catch (error) {
        toast.error('Hasil cek gagal disimpan', getErrorMessage(error));
    } finally {
        markingId.value = null;
    }
}

onMounted(() => loadComplaints(1));
</script>

<template>
    <div>
        <section class="relative isolate overflow-hidden bg-hero" aria-labelledby="complaints-heading">
            <div class="pointer-events-none absolute inset-0 -z-10 bg-grid-fade" aria-hidden="true" />
            <div class="mx-auto max-w-6xl px-4 pt-10 pb-12 sm:px-6 sm:pt-14 sm:pb-14">
                <h1 id="complaints-heading" class="font-display text-3xl font-semibold tracking-tight text-ink-50 sm:text-4xl">Aduan</h1>
                <p class="mt-2 max-w-2xl text-ink-400">
                    Status Nawala dan aduan semua link di satu tempat. Untuk mengecek sendiri, tekan
                    <span class="font-medium text-ink-200">Cek</span>: alamat link tersalin dan aduankonten.id terbuka di tab
                    baru. Lalu tandai hasilnya di sini.
                </p>
                <p v-if="automaticCheckNotice" class="mt-3 flex max-w-2xl items-start gap-2 text-sm text-ink-300" role="status">
                    <component
                        :is="automaticCheckNotice.isProblem ? CircleAlert : RefreshCw"
                        class="mt-0.5 size-4 shrink-0 text-brand-400"
                        aria-hidden="true"
                    />
                    {{ automaticCheckNotice.text }}
                </p>
                <AppButton variant="secondary" size="sm" class="mt-4" @click="isTelegramDialogOpen = true">
                    <Send class="size-4" aria-hidden="true" />
                    Notifikasi Telegram
                </AppButton>
            </div>
        </section>

        <div class="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
            <div
                class="grid grid-cols-2 gap-px overflow-hidden rounded-3xl border border-ink-200/70 bg-ink-200/70 shadow-card lg:grid-cols-5"
                role="group"
                aria-label="Rekapan aduan. Pilih satu untuk menyaring tabel."
            >
                <button
                    v-for="filter in SUMMARY_FILTERS"
                    :key="filter.countKey"
                    type="button"
                    class="flex cursor-pointer flex-col items-start gap-1 px-5 py-4 text-left transition-colors first:col-span-2 lg:first:col-span-1"
                    :class="statusFilter === filter.status ? 'bg-brand-50 ring-2 ring-brand-400 ring-inset' : 'bg-surface hover:bg-ink-50'"
                    :aria-pressed="statusFilter === filter.status"
                    @click="statusFilter = filter.status"
                >
                    <span
                        class="font-display text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl"
                        :class="isAlerting(filter) ? 'text-danger-700' : 'text-ink-900'"
                    >
                        {{ summaryCountOf(filter) }}
                    </span>
                    <span class="text-sm text-ink-600">{{ filter.label }}</span>
                </button>
            </div>

            <section
                class="mt-6 flex gap-3 rounded-2xl border border-warning-600/20 bg-warning-50 p-4 text-sm text-ink-700"
                aria-labelledby="complaint-guide-heading"
            >
                <CircleAlert class="mt-0.5 size-5 shrink-0 text-warning-700" aria-hidden="true" />
                <div>
                    <h2 id="complaint-guide-heading" class="font-semibold text-ink-900">Kalau mengecek sendiri di aduankonten.id</h2>
                    <ul class="mt-1.5 list-disc space-y-1 pl-5">
                        <li>
                            Muncul “Sudah ada yang melaporkan konten ini!”: tekan <strong>Lain Kali</strong>, lalu tandai
                            <strong>Ada aduan</strong>.
                        </li>
                        <li>
                            Muncul formulir “Buat Laporan Konten”: tutup tabnya, lalu tandai <strong>Tidak ada</strong>.
                        </li>
                    </ul>
                    <p class="mt-2 font-medium text-warning-700">
                        Jangan isi atau kirim formulir itu. Kalau terkirim, link Anda sendiri yang jadi terlapor.
                    </p>
                </div>
            </section>

            <div class="mt-6 mb-5 flex flex-col gap-3">
                <div class="flex flex-wrap items-center gap-2 sm:gap-3">
                    <div class="relative w-full sm:w-72">
                        <label for="complaint-search" class="sr-only">Cari link</label>
                        <Search class="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-ink-400" aria-hidden="true" />
                        <input
                            id="complaint-search"
                            v-model="searchText"
                            type="text"
                            enterkeyhint="search"
                            autocomplete="off"
                            placeholder="Cari judul atau link…"
                            class="h-11 w-full rounded-full border border-ink-200 bg-surface pr-11 pl-11 text-base text-ink-900 shadow-card transition-colors placeholder:text-ink-400 focus:border-brand-400 focus:ring-2 focus:ring-brand-100 focus:outline-none sm:text-sm"
                        />
                        <button
                            v-if="searchText"
                            type="button"
                            class="absolute top-1/2 right-1.5 grid size-8 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-ink-400 hover:bg-ink-100 hover:text-ink-700"
                            aria-label="Hapus pencarian"
                            @click="clearSearch"
                        >
                            <X class="size-4" />
                        </button>
                    </div>
                    <div class="flex w-full min-w-0 items-center sm:w-auto">
                        <span id="complaint-site-filter-label" class="sr-only">Saring menurut situs</span>
                        <SitePicker
                            v-model="siteFilter"
                            tone="light"
                            label-id="complaint-site-filter-label"
                            placeholder="Semua situs"
                            is-clearable
                        />
                    </div>
                </div>
                <p v-if="hasLoadedOnce && !errorMessage" class="text-sm text-ink-500" aria-live="polite">
                    <template v-if="activeKeyword">
                        <span class="font-mono font-medium text-ink-800">{{ pagination.total }}</span> link cocok dengan
                        “{{ activeKeyword }}”
                    </template>
                    <template v-else>
                        Menampilkan {{ domains.length }} dari
                        <span class="font-mono font-medium text-ink-800">{{ pagination.total }}</span> link
                    </template>
                </p>
            </div>

            <div
                v-if="!hasLoadedOnce"
                class="divide-y divide-ink-200/80 rounded-3xl border border-ink-200/70 bg-surface"
                aria-busy="true"
                aria-label="Memuat data aduan"
            >
                <div v-for="placeholder in 3" :key="placeholder" class="flex animate-pulse flex-col gap-2 p-5">
                    <div class="h-4 w-48 rounded bg-ink-100" />
                    <div class="h-3 w-32 rounded bg-ink-100" />
                </div>
            </div>

            <div v-else-if="errorMessage" class="rounded-3xl border border-ink-200/70 bg-surface">
                <EmptyState :icon="CircleAlert" title="Data aduan gagal dimuat" :description="errorMessage">
                    <AppButton variant="secondary" @click="loadComplaints()">Muat ulang</AppButton>
                </EmptyState>
            </div>

            <div v-else-if="domains.length === 0 && activeKeyword" class="rounded-3xl border border-ink-200/70 bg-surface">
                <EmptyState
                    :icon="SearchX"
                    :title="`Tidak ada link yang cocok dengan “${activeKeyword}”`"
                    description="Coba kata lain dari judul atau alamat link, misalnya nama domainnya."
                >
                    <AppButton variant="secondary" @click="clearSearch">Hapus pencarian</AppButton>
                </EmptyState>
            </div>

            <div v-else-if="domains.length === 0 && statusFilter !== null" class="rounded-3xl border border-ink-200/70 bg-surface">
                <EmptyState :icon="Check" title="Tidak ada link dengan status ini" description="Pilih kartu lain di rekapan untuk melihat link lainnya.">
                    <AppButton variant="secondary" @click="statusFilter = null">Tampilkan semua link</AppButton>
                </EmptyState>
            </div>

            <div v-else-if="domains.length === 0" class="rounded-3xl border border-dashed border-ink-300 bg-surface/60">
                <EmptyState :icon="Globe" title="Belum ada link" description="Link yang ditambahkan di menu Domain saya akan muncul di sini." />
            </div>

            <div
                v-else
                class="overflow-hidden rounded-3xl border border-ink-200/70 bg-surface shadow-card transition-opacity"
                :class="{ 'opacity-60': isLoading }"
                :aria-busy="isLoading"
            >
                <table class="w-full table-fixed text-left">
                    <thead class="border-b border-ink-200/70 text-xs tracking-wider text-ink-400 uppercase">
                        <tr v-for="headerGroup in table.getHeaderGroups()" :key="headerGroup.id">
                            <th
                                v-for="header in headerGroup.headers"
                                :key="header.id"
                                scope="col"
                                class="px-5 py-3.5 font-medium"
                                :class="COLUMN_CLASSES[header.column.id]"
                            >
                                <FlexRender v-if="!header.isPlaceholder" :header="header" />
                            </th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-ink-200/70">
                        <tr v-for="row in table.getRowModel().rows" :key="row.id" class="transition-colors hover:bg-brand-50/50">
                            <td
                                v-for="cell in row.getAllCells()"
                                :key="cell.id"
                                class="px-5 py-4 align-middle"
                                :class="COLUMN_CLASSES[cell.column.id]"
                            >
                                <FlexRender :cell="cell" />
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>

            <div v-if="pagination.last_page > 1" class="mt-8">
                <AppPagination :page="pagination.page" :total="pagination.total" :per-page="pagination.per_page" @update:page="loadComplaints" />
            </div>
        </div>

        <TelegramSettingDialog v-model:open="isTelegramDialogOpen" />
    </div>
</template>

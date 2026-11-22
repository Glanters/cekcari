<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { CircleAlert, FolderOpen, Pencil, Plus, Search, SearchX, Trash2, X } from 'lucide-vue-next';
import AppButton from '@/components/AppButton.vue';
import AppPagination from '@/components/AppPagination.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import EmptyState from '@/components/EmptyState.vue';
import GoldButton from '@/components/GoldButton.vue';
import SiteFormDialog from '@/components/SiteFormDialog.vue';
import http from '@/lib/http';
import { getErrorMessage } from '@/lib/apiErrors';
import { debounce } from '@/lib/debounce';
import { useToast } from '@/composables/useToast';

const PER_PAGE = 10;
const SEARCH_DELAY_MS = 300;
// Nama member yang ditampilkan per situs; sisanya diringkas "+n".
const MAX_VISIBLE_MEMBERS = 3;

const toast = useToast();
const sites = ref([]);
const pagination = ref({ page: 1, per_page: PER_PAGE, total: 0, last_page: 1 });
const isLoading = ref(true);
const hasLoadedOnce = ref(false);
const errorMessage = ref('');
const searchText = ref('');
const activeKeyword = ref('');
const editingSite = ref(null);
const isFormOpen = ref(false);
const sitePendingDeletion = ref(null);
const isDeleteDialogOpen = ref(false);
const isDeleting = ref(false);
let latestRequestId = 0;

async function loadSites(page = pagination.value.page) {
    const requestId = ++latestRequestId;
    const keyword = searchText.value.trim();
    isLoading.value = true;
    errorMessage.value = '';

    try {
        const response = await http.get('/sites', { params: { page, per_page: PER_PAGE, q: keyword || undefined } });

        if (requestId !== latestRequestId) {
            return;
        }

        sites.value = response.data.data.items;
        pagination.value = response.data.data.pagination;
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

const searchSites = debounce(() => loadSites(1), SEARCH_DELAY_MS);

watch(searchText, searchSites);
onBeforeUnmount(() => searchSites.cancel());
onMounted(() => loadSites(1));

function clearSearch() {
    searchText.value = '';
    searchSites.cancel();
    loadSites(1);
}

function openCreate() {
    editingSite.value = null;
    isFormOpen.value = true;
}

function openEdit(site) {
    editingSite.value = site;
    isFormOpen.value = true;
}

function askDelete(site) {
    sitePendingDeletion.value = site;
    isDeleteDialogOpen.value = true;
}

async function deleteSite() {
    isDeleting.value = true;

    try {
        await http.delete(`/sites/${sitePendingDeletion.value.id}`);
        toast.success('Situs dihapus', `Link di ${sitePendingDeletion.value.name} kembali dikelola pemiliknya.`);
        isDeleteDialogOpen.value = false;
        const isLastItemOnPage = sites.value.length === 1 && pagination.value.page > 1;
        await loadSites(isLastItemOnPage ? pagination.value.page - 1 : pagination.value.page);
    } catch (error) {
        toast.error('Gagal menghapus situs', getErrorMessage(error));
    } finally {
        isDeleting.value = false;
    }
}

function memberSummary(site) {
    const names = site.members.slice(0, MAX_VISIBLE_MEMBERS).map((member) => member.name);
    const hiddenCount = site.members.length - names.length;

    return hiddenCount > 0 ? `${names.join(', ')} +${hiddenCount}` : names.join(', ');
}
</script>

<template>
    <div>
        <section class="relative isolate overflow-hidden bg-hero" aria-labelledby="sites-heading">
            <div class="pointer-events-none absolute inset-0 -z-10 bg-grid-fade" aria-hidden="true" />
            <div class="mx-auto flex max-w-6xl flex-col gap-5 px-4 pt-10 pb-12 sm:flex-row sm:items-end sm:justify-between sm:px-6 sm:pt-14 sm:pb-16">
                <div>
                    <h1 id="sites-heading" class="font-display text-3xl font-semibold tracking-tight text-ink-50 sm:text-4xl">Situs</h1>
                    <p class="mt-2 max-w-xl text-ink-400">
                        Kelompokkan link per situs, lalu bagikan ke member. Member hanya bisa menambah dan mengelola link di
                        situs yang dibagikan kepadanya.
                    </p>
                </div>
                <GoldButton type="button" @click="openCreate">
                    <Plus class="size-4" aria-hidden="true" />
                    Situs baru
                </GoldButton>
            </div>
        </section>

        <div class="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
            <div class="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="relative w-full sm:max-w-sm">
                    <label for="site-search" class="sr-only">Cari situs</label>
                    <Search class="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-ink-400" aria-hidden="true" />
                    <input
                        id="site-search"
                        v-model="searchText"
                        type="text"
                        enterkeyhint="search"
                        autocomplete="off"
                        placeholder="Cari nama situs…"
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
                <p v-if="hasLoadedOnce" class="text-sm text-ink-500" aria-live="polite">
                    <span class="font-mono font-medium text-ink-800">{{ pagination.total }}</span> situs
                </p>
            </div>

            <div
                v-if="!hasLoadedOnce"
                class="divide-y divide-ink-200/80 rounded-3xl border border-ink-200/70 bg-surface"
                aria-busy="true"
                aria-label="Memuat situs"
            >
                <div v-for="placeholder in 3" :key="placeholder" class="flex animate-pulse flex-col gap-2 p-5">
                    <div class="h-4 w-40 rounded bg-ink-100" />
                    <div class="h-3 w-64 rounded bg-ink-100" />
                </div>
            </div>

            <div v-else-if="errorMessage" class="rounded-3xl border border-ink-200/70 bg-surface">
                <EmptyState :icon="CircleAlert" title="Daftar situs gagal dimuat" :description="errorMessage">
                    <AppButton variant="secondary" @click="loadSites()">Muat ulang daftar</AppButton>
                </EmptyState>
            </div>

            <div v-else-if="sites.length === 0 && activeKeyword" class="rounded-3xl border border-ink-200/70 bg-surface">
                <EmptyState :icon="SearchX" :title="`Tidak ada situs yang cocok dengan “${activeKeyword}”`">
                    <AppButton variant="secondary" @click="clearSearch">Hapus pencarian</AppButton>
                </EmptyState>
            </div>

            <div v-else-if="sites.length === 0" class="rounded-3xl border border-dashed border-ink-300 bg-surface/60">
                <EmptyState
                    :icon="FolderOpen"
                    title="Belum ada situs"
                    description="Buat situs pertama, misalnya satu merek, lalu pilih member yang mengelolanya."
                >
                    <AppButton @click="openCreate">
                        <Plus class="size-4" aria-hidden="true" />
                        Buat situs
                    </AppButton>
                </EmptyState>
            </div>

            <ul
                v-else
                class="divide-y divide-ink-200/70 overflow-hidden rounded-3xl border border-ink-200/70 bg-surface shadow-card transition-opacity"
                :class="{ 'opacity-60': isLoading }"
                :aria-busy="isLoading"
            >
                <li v-for="site in sites" :key="site.id" class="flex items-center gap-4 p-5">
                    <span class="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700" aria-hidden="true">
                        <FolderOpen class="size-5" />
                    </span>
                    <div class="min-w-0 flex-1">
                        <p class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                            <span class="truncate font-medium text-ink-900">{{ site.name }}</span>
                            <span class="font-mono text-xs text-ink-500">{{ site.domains_count }} link</span>
                        </p>
                        <p class="mt-1 truncate text-sm" :class="site.members.length ? 'text-ink-600' : 'text-warning-700'">
                            {{ site.members.length ? memberSummary(site) : 'Belum dibagikan ke member mana pun' }}
                        </p>
                    </div>
                    <div class="flex shrink-0 items-center gap-1">
                        <button
                            type="button"
                            class="grid size-10 cursor-pointer place-items-center rounded-full text-ink-500 transition-colors hover:bg-brand-50 hover:text-brand-700"
                            :aria-label="`Ubah situs ${site.name}`"
                            title="Ubah"
                            @click="openEdit(site)"
                        >
                            <Pencil class="size-4" aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            class="grid size-10 cursor-pointer place-items-center rounded-full text-ink-400 transition-colors hover:bg-danger-50 hover:text-danger-600"
                            :aria-label="`Hapus situs ${site.name}`"
                            title="Hapus"
                            @click="askDelete(site)"
                        >
                            <Trash2 class="size-4" aria-hidden="true" />
                        </button>
                    </div>
                </li>
            </ul>

            <div v-if="pagination.last_page > 1" class="mt-6">
                <AppPagination
                    :page="pagination.page"
                    :total="pagination.total"
                    :per-page="pagination.per_page"
                    @update:page="loadSites"
                />
            </div>
        </div>

        <SiteFormDialog v-model:open="isFormOpen" :site="editingSite" @saved="loadSites()" />

        <ConfirmDialog
            v-model:open="isDeleteDialogOpen"
            :title="`Hapus situs ${sitePendingDeletion?.name ?? ''}?`"
            description="Link di dalamnya tidak ikut terhapus: link dilepas dari situs dan kembali dikelola pemiliknya masing-masing. Member situs ini tidak lagi bisa mengelolanya."
            :is-processing="isDeleting"
            @confirm="deleteSite"
        />
    </div>
</template>

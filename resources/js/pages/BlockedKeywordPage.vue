<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useForm } from 'vee-validate';
import { Ban, CircleAlert, Plus, Search, Trash2 } from 'lucide-vue-next';
import AppButton from '@/components/AppButton.vue';
import AppInput from '@/components/AppInput.vue';
import AppPagination from '@/components/AppPagination.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import EmptyState from '@/components/EmptyState.vue';
import http from '@/lib/http';
import { debounce } from '@/lib/debounce';
import { getErrorMessage, getFieldErrors } from '@/lib/apiErrors';
import { isRequired } from '@/lib/validators';
import { useToast } from '@/composables/useToast';

const PER_PAGE = 50;
const SEARCH_DELAY_MS = 300;

const toast = useToast();
const keywords = ref([]);
const pagination = ref({ page: 1, per_page: PER_PAGE, total: 0, last_page: 1 });
const filter = ref('');
const isLoading = ref(true);
const errorMessage = ref('');
const keywordPendingDeletion = ref(null);
const isDeleteDialogOpen = ref(false);
const isDeleting = ref(false);

const { defineField, errors, handleSubmit, isSubmitting, setErrors, resetForm } = useForm({
    validationSchema: { phrase: isRequired('Kata atau kalimat') },
    initialValues: { phrase: '' },
});

const [phrase] = defineField('phrase');

async function loadKeywords(page = pagination.value.page) {
    isLoading.value = true;
    errorMessage.value = '';

    try {
        const response = await http.get('/blocked-keywords', {
            params: { page, per_page: PER_PAGE, q: filter.value.trim() || undefined },
        });
        keywords.value = response.data.data.items;
        pagination.value = response.data.data.pagination;
    } catch (error) {
        errorMessage.value = getErrorMessage(error);
    } finally {
        isLoading.value = false;
    }
}

const searchKeywords = debounce(() => loadKeywords(1), SEARCH_DELAY_MS);

const addKeyword = handleSubmit(async (values) => {
    try {
        const response = await http.post('/blocked-keywords', values);
        toast.success(response.data.message);
        resetForm({ values: { phrase: '' } });
        filter.value = '';
        await loadKeywords(1);
    } catch (error) {
        setErrors(getFieldErrors(error));

        if (error.response?.status !== 422) {
            toast.error('Kata gagal ditambahkan', getErrorMessage(error));
        }
    }
});

function askDelete(keyword) {
    keywordPendingDeletion.value = keyword;
    isDeleteDialogOpen.value = true;
}

async function deleteKeyword() {
    isDeleting.value = true;

    try {
        const response = await http.delete(`/blocked-keywords/${keywordPendingDeletion.value.id}`);
        toast.success(response.data.message);
        isDeleteDialogOpen.value = false;
        const isLastItemOnPage = keywords.value.length === 1 && pagination.value.page > 1;
        await loadKeywords(isLastItemOnPage ? pagination.value.page - 1 : pagination.value.page);
    } catch (error) {
        toast.error('Kata gagal dihapus', getErrorMessage(error));
    } finally {
        isDeleting.value = false;
    }
}

onMounted(() => loadKeywords(1));
onBeforeUnmount(() => searchKeywords.cancel());
</script>

<template>
    <div>
        <section class="relative isolate overflow-hidden bg-hero" aria-labelledby="blocked-keywords-heading">
            <div class="pointer-events-none absolute inset-0 -z-10 bg-grid-fade" aria-hidden="true" />
            <div class="mx-auto max-w-6xl px-4 pt-10 pb-12 sm:px-6 sm:pt-14 sm:pb-14">
                <h1 id="blocked-keywords-heading" class="font-display text-3xl font-semibold tracking-tight text-ink-50 sm:text-4xl">
                    Kata blokir
                </h1>
                <p class="mt-2 max-w-2xl text-ink-400">
                    Pencarian yang memuat kata di sini hanya menampilkan situs dari carikan.id, tanpa hasil dari web luar.
                </p>
            </div>
        </section>

        <div class="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
            <section class="rounded-3xl border border-ink-200/70 bg-surface p-6" aria-labelledby="add-keyword-heading">
                <div class="flex items-start gap-3">
                    <span class="grid size-9 shrink-0 place-items-center rounded-xl bg-ink-100 text-ink-600">
                        <Ban class="size-4" aria-hidden="true" />
                    </span>
                    <div>
                        <h2 id="add-keyword-heading" class="font-display text-lg font-semibold text-ink-900">Tambah kata</h2>
                        <p class="mt-1 text-sm text-ink-600">
                            Spasi dan tanda baca diabaikan. Kata “toto” juga berlaku untuk pencarian “mawar toto”, “to to”, dan
                            “danatoto”.
                        </p>
                    </div>
                </div>

                <form class="mt-5 flex flex-col gap-3 sm:flex-row sm:items-start" novalidate @submit="addKeyword">
                    <AppInput
                        v-model="phrase"
                        field-id="blocked-keyword-phrase"
                        class="sm:flex-1"
                        label="Kata atau kalimat"
                        placeholder="toto"
                        :max-length="100"
                        :error="errors.phrase"
                    />
                    <AppButton type="submit" class="sm:mt-6.5" :is-loading="isSubmitting">
                        <Plus v-if="!isSubmitting" class="size-4" aria-hidden="true" />
                        Tambah
                    </AppButton>
                </form>
            </section>

            <section class="mt-6 rounded-3xl border border-ink-200/70 bg-surface p-6" aria-labelledby="keyword-list-heading">
                <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <h2 id="keyword-list-heading" class="font-display text-lg font-semibold text-ink-900">
                        Daftar kata
                        <span class="ml-1 font-mono text-sm font-medium text-ink-500">{{ pagination.total.toLocaleString('id-ID') }}</span>
                    </h2>
                    <div class="relative w-full sm:w-64">
                        <label for="blocked-keyword-search" class="sr-only">Cari kata blokir</label>
                        <Search class="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-ink-400" aria-hidden="true" />
                        <input
                            id="blocked-keyword-search"
                            v-model="filter"
                            type="text"
                            enterkeyhint="search"
                            autocomplete="off"
                            placeholder="Cari kata…"
                            class="h-11 w-full rounded-full border border-ink-200 bg-surface pr-4 pl-11 text-base text-ink-900 transition-colors placeholder:text-ink-400 focus:border-brand-400 focus:ring-2 focus:ring-brand-100 focus:outline-none sm:text-sm"
                            @input="searchKeywords"
                        />
                    </div>
                </div>

                <div class="mt-5">
                    <div v-if="isLoading && keywords.length === 0" class="h-16 animate-pulse rounded-2xl bg-ink-100" aria-busy="true" />

                    <EmptyState v-else-if="errorMessage" :icon="CircleAlert" title="Kata blokir gagal dimuat" :description="errorMessage">
                        <AppButton variant="secondary" @click="loadKeywords()">Muat ulang</AppButton>
                    </EmptyState>

                    <p
                        v-else-if="keywords.length === 0"
                        class="rounded-2xl border border-dashed border-ink-300 px-4 py-6 text-center text-sm text-ink-500"
                    >
                        <template v-if="filter.trim()">Tidak ada kata yang cocok dengan “{{ filter.trim() }}”.</template>
                        <template v-else>Belum ada kata blokir. Semua pencarian bisa menampilkan hasil dari web luar.</template>
                    </p>

                    <ul v-else class="divide-y divide-ink-200/70 rounded-2xl border border-ink-200/70" aria-label="Daftar kata blokir">
                        <li v-for="keyword in keywords" :key="keyword.id" class="flex items-center gap-3 px-4 py-3">
                            <p class="min-w-0 flex-1 text-sm font-medium break-words text-ink-900">{{ keyword.phrase }}</p>
                            <button
                                type="button"
                                class="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-ink-400 transition-colors hover:bg-danger-50 hover:text-danger-600"
                                :aria-label="`Hapus ${keyword.phrase} dari kata blokir`"
                                @click="askDelete(keyword)"
                            >
                                <Trash2 class="size-4" aria-hidden="true" />
                            </button>
                        </li>
                    </ul>

                    <div v-if="pagination.last_page > 1" class="mt-4">
                        <AppPagination :page="pagination.page" :total="pagination.total" :per-page="pagination.per_page" @update:page="loadKeywords" />
                    </div>
                </div>
            </section>
        </div>

        <ConfirmDialog
            v-model:open="isDeleteDialogOpen"
            title="Hapus kata ini?"
            :description="`Pencarian yang memuat “${keywordPendingDeletion?.phrase ?? ''}” bisa kembali menampilkan hasil dari web luar.`"
            :is-processing="isDeleting"
            @confirm="deleteKeyword"
        />
    </div>
</template>

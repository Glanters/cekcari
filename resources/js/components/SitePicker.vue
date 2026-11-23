<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ComboboxAnchor, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxPortal, ComboboxRoot, ComboboxViewport } from 'reka-ui';
import { ChevronDown, FolderOpen, X } from 'lucide-vue-next';
import http from '@/lib/http';
import { getErrorMessage } from '@/lib/apiErrors';
import { debounce } from '@/lib/debounce';
import { useToast } from '@/composables/useToast';

const SEARCH_DELAY_MS = 250;
const SITES_PER_PAGE = 20;

const props = defineProps({
    // "dark" di atas latar gelap (bilah tambah link), "light" di kartu panel.
    tone: { type: String, default: 'dark', validator: (value) => ['dark', 'light'].includes(value) },
    // Teks saat belum ada situs dipilih; superadmin boleh tanpa situs, member wajib memilih.
    placeholder: { type: String, default: 'Pilih situs' },
    isClearable: { type: Boolean, default: false },
    labelId: { type: String, required: true },
    isDisabled: { type: Boolean, default: false },
});

const emit = defineEmits(['loaded']);
const site = defineModel({ type: Object, default: null });

const toast = useToast();
const searchTerm = ref('');
const sites = ref([]);
const isOpen = ref(false);
let latestRequestId = 0;

async function loadSites(keyword) {
    const requestId = ++latestRequestId;

    try {
        const response = await http.get('/sites', { params: { q: keyword || undefined, per_page: SITES_PER_PAGE } });

        // Jawaban dari ketikan sebelumnya yang datang terlambat diabaikan.
        if (requestId === latestRequestId) {
            sites.value = response.data.data.items;

            if (keyword === '') {
                emit('loaded', { sites: sites.value, total: response.data.data.pagination.total });
            }
        }
    } catch (error) {
        toast.error('Daftar situs gagal dimuat', getErrorMessage(error));
    }
}

const searchSites = debounce((keyword) => loadSites(keyword), SEARCH_DELAY_MS);

watch(searchTerm, (keyword) => searchSites(keyword.trim()));
onMounted(() => loadSites(''));
onBeforeUnmount(() => searchSites.cancel());

function clearSelection() {
    site.value = null;
    searchTerm.value = '';
}

const TONE_CLASSES = {
    dark: {
        anchor: 'border-white/15 bg-white/5 text-ink-50 focus-within:border-brand-300/60',
        icon: 'text-brand-300',
        placeholder: 'placeholder:text-ink-300',
        clear: 'text-ink-400 hover:bg-white/10 hover:text-ink-50',
        content: 'border-white/15 bg-ink-900 shadow-glass',
        item: 'text-ink-50 data-[highlighted]:bg-white/10',
        muted: 'text-ink-400',
    },
    light: {
        anchor: 'border-ink-200 bg-surface text-ink-900 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100',
        icon: 'text-brand-600',
        placeholder: 'placeholder:text-ink-400',
        clear: 'text-ink-400 hover:bg-ink-100 hover:text-ink-700',
        content: 'border-ink-200 bg-surface shadow-popover',
        item: 'text-ink-900 data-[highlighted]:bg-ink-100',
        muted: 'text-ink-500',
    },
};
</script>

<template>
    <ComboboxRoot
        v-model="site"
        v-model:open="isOpen"
        by="id"
        ignore-filter
        :disabled="isDisabled"
        class="relative min-w-0 flex-1 sm:max-w-sm"
    >
        <ComboboxAnchor
            class="flex h-10 items-center gap-2 rounded-full border pr-1.5 pl-3.5 transition-colors"
            :class="[TONE_CLASSES[tone].anchor, { 'opacity-60': isDisabled }]"
        >
            <FolderOpen class="size-4 shrink-0" :class="TONE_CLASSES[tone].icon" aria-hidden="true" />
            <ComboboxInput
                v-model="searchTerm"
                :display-value="(selected) => selected?.name ?? ''"
                :placeholder="placeholder"
                :aria-labelledby="labelId"
                class="min-w-0 flex-1 truncate bg-transparent text-sm outline-none"
                :class="TONE_CLASSES[tone].placeholder"
                @focus="isOpen = true"
            />
            <button
                v-if="site && isClearable && !isDisabled"
                type="button"
                class="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full"
                :class="TONE_CLASSES[tone].clear"
                aria-label="Kosongkan pilihan situs"
                @click="clearSelection"
            >
                <X class="size-4" />
            </button>
            <ChevronDown v-else class="size-4 shrink-0" :class="TONE_CLASSES[tone].muted" aria-hidden="true" />
        </ComboboxAnchor>

        <!-- Dirender di luar bagian atas halaman yang overflow-hidden, supaya daftar tidak terpotong atau tertimpa. -->
        <ComboboxPortal>
            <ComboboxContent
                position="popper"
                :side-offset="6"
                class="z-50 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border p-1.5"
                :class="TONE_CLASSES[tone].content"
            >
                <ComboboxViewport class="max-h-72">
                    <ComboboxEmpty class="px-3 py-2.5 text-sm" :class="TONE_CLASSES[tone].muted">Tidak ada situs yang cocok.</ComboboxEmpty>
                    <ComboboxItem
                        v-for="candidate in sites"
                        :key="candidate.id"
                        :value="candidate"
                        class="flex cursor-pointer items-baseline justify-between gap-3 rounded-xl px-3 py-2 text-sm outline-none"
                        :class="TONE_CLASSES[tone].item"
                    >
                        <span class="truncate">{{ candidate.name }}</span>
                        <span class="shrink-0 font-mono text-xs" :class="TONE_CLASSES[tone].muted">{{ candidate.domains_count }} link</span>
                    </ComboboxItem>
                </ComboboxViewport>
            </ComboboxContent>
        </ComboboxPortal>
    </ComboboxRoot>
</template>

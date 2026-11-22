<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import {
    ComboboxAnchor,
    ComboboxContent,
    ComboboxEmpty,
    ComboboxInput,
    ComboboxItem,
    ComboboxItemIndicator,
    ComboboxPortal,
    ComboboxRoot,
    ComboboxViewport,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogOverlay,
    DialogPortal,
    DialogRoot,
    DialogTitle,
} from 'reka-ui';
import { Check, Search, X } from 'lucide-vue-next';
import AppButton from '@/components/AppButton.vue';
import AppInput from '@/components/AppInput.vue';
import FormField from '@/components/FormField.vue';
import http from '@/lib/http';
import { getErrorMessage, getFieldErrors } from '@/lib/apiErrors';
import { debounce } from '@/lib/debounce';
import { useToast } from '@/composables/useToast';

const SEARCH_DELAY_MS = 250;
// Sama dengan batas di server (siteValidator.ts).
const MAX_SITE_NAME_LENGTH = 100;

const props = defineProps({
    // null untuk membuat situs baru.
    site: { type: Object, default: null },
});

const emit = defineEmits(['saved']);
const isOpen = defineModel('open', { type: Boolean, default: false });

const toast = useToast();
const name = ref('');
const members = ref([]);
const errors = ref({});
const isSaving = ref(false);
const searchTerm = ref('');
const candidates = ref([]);
const isPickerOpen = ref(false);
let latestRequestId = 0;

const isEditing = computed(() => props.site !== null);

watch(isOpen, (isOpening) => {
    if (isOpening) {
        name.value = props.site?.name ?? '';
        members.value = props.site ? props.site.members.map((member) => ({ ...member })) : [];
        errors.value = {};
        searchTerm.value = '';
    }
});

// Kandidat member: akun aktif dari daftar yang sama dengan pilihan pemilik link.
async function loadCandidates(keyword) {
    const requestId = ++latestRequestId;

    try {
        const response = await http.get('/domain-owners', { params: { q: keyword || undefined } });

        if (requestId === latestRequestId) {
            candidates.value = response.data.data.items;
        }
    } catch (error) {
        toast.error('Daftar member gagal dimuat', getErrorMessage(error));
    }
}

const searchCandidates = debounce((keyword) => loadCandidates(keyword), SEARCH_DELAY_MS);

watch(searchTerm, (keyword) => searchCandidates(keyword.trim()));
watch(isPickerOpen, (isOpening) => {
    if (isOpening && candidates.value.length === 0) {
        loadCandidates('');
    }
});
onBeforeUnmount(() => searchCandidates.cancel());

function removeMember(memberId) {
    members.value = members.value.filter((member) => member.id !== memberId);
}

async function save() {
    isSaving.value = true;
    errors.value = {};

    const payload = { name: name.value.trim(), user_ids: members.value.map((member) => member.id) };

    try {
        const response = isEditing.value
            ? await http.put(`/sites/${props.site.id}`, payload)
            : await http.post('/sites', payload);
        toast.success(response.data.message, response.data.data.name);
        emit('saved', response.data.data);
        isOpen.value = false;
    } catch (error) {
        errors.value = getFieldErrors(error);

        if (error.response?.status !== 422) {
            toast.error('Situs gagal disimpan', getErrorMessage(error));
        }
    } finally {
        isSaving.value = false;
    }
}
</script>

<template>
    <DialogRoot v-model:open="isOpen">
        <DialogPortal>
            <DialogOverlay class="fixed inset-0 z-40 bg-ink-950/50 backdrop-blur-sm data-[state=open]:animate-fade-in" />
            <DialogContent
                class="fixed inset-x-4 top-1/2 z-50 mx-auto max-h-dialog max-w-lg -translate-y-1/2 overflow-y-auto rounded-3xl bg-canvas shadow-popover data-[state=open]:animate-fade-in"
            >
                <form novalidate @submit.prevent="save">
                    <div class="flex items-start gap-4 border-b border-ink-200/70 bg-surface p-5 sm:p-6">
                        <div class="min-w-0 flex-1">
                            <DialogTitle class="font-display text-lg font-semibold text-ink-950">
                                {{ isEditing ? 'Ubah situs' : 'Situs baru' }}
                            </DialogTitle>
                            <DialogDescription class="mt-1 text-sm text-ink-500">
                                Member yang dipilih bisa menambah dan mengelola semua link di situs ini.
                            </DialogDescription>
                        </div>
                        <DialogClose
                            class="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-700"
                            aria-label="Tutup"
                        >
                            <X class="size-4" />
                        </DialogClose>
                    </div>

                    <div class="flex flex-col gap-5 p-5 sm:p-6">
                        <AppInput
                            v-model="name"
                            field-id="site-name"
                            label="Nama situs"
                            placeholder="Indrabet"
                            :max-length="MAX_SITE_NAME_LENGTH"
                            :error="errors.name"
                        />

                        <FormField
                            label="Member"
                            field-id="site-members"
                            :error="errors.user_ids"
                            hint="Satu situs boleh dikelola beberapa member."
                        >
                            <ComboboxRoot
                                v-model="members"
                                v-model:open="isPickerOpen"
                                by="id"
                                multiple
                                ignore-filter
                                class="relative"
                            >
                                <ComboboxAnchor
                                    class="flex h-11 items-center gap-2 rounded-lg border bg-surface px-3 transition-colors focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100"
                                    :class="errors.user_ids ? 'border-danger-600' : 'border-ink-200'"
                                >
                                    <Search class="size-4 shrink-0 text-ink-400" aria-hidden="true" />
                                    <ComboboxInput
                                        id="site-members"
                                        v-model="searchTerm"
                                        placeholder="Cari nama atau email member…"
                                        class="min-w-0 flex-1 bg-transparent text-sm text-ink-900 outline-none placeholder:text-ink-400"
                                        @focus="isPickerOpen = true"
                                    />
                                </ComboboxAnchor>
                                <!-- Di portal agar daftar tidak terpotong area gulir dialog. -->
                                <ComboboxPortal>
                                    <ComboboxContent
                                        position="popper"
                                        :side-offset="6"
                                        class="z-50 w-80 max-w-full overflow-hidden rounded-2xl border border-ink-200 bg-surface p-1.5 shadow-popover"
                                    >
                                        <ComboboxViewport class="max-h-64">
                                            <ComboboxEmpty class="px-3 py-2.5 text-sm text-ink-500">
                                                Tidak ada member aktif yang cocok.
                                            </ComboboxEmpty>
                                            <ComboboxItem
                                                v-for="candidate in candidates"
                                                :key="candidate.id"
                                                :value="candidate"
                                                class="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm outline-none data-[highlighted]:bg-ink-100"
                                            >
                                                <span class="min-w-0 flex-1">
                                                    <span class="block truncate text-ink-900">{{ candidate.name }}</span>
                                                    <span class="block truncate font-mono text-xs text-ink-500">{{ candidate.email }}</span>
                                                </span>
                                                <ComboboxItemIndicator>
                                                    <Check class="size-4 text-brand-600" aria-hidden="true" />
                                                </ComboboxItemIndicator>
                                            </ComboboxItem>
                                        </ComboboxViewport>
                                    </ComboboxContent>
                                </ComboboxPortal>
                            </ComboboxRoot>

                            <ul v-if="members.length" class="mt-1 flex flex-wrap gap-2" aria-label="Member terpilih">
                                <li
                                    v-for="member in members"
                                    :key="member.id"
                                    class="inline-flex items-center gap-1 rounded-full bg-ink-100 py-1 pr-1 pl-3 text-sm text-ink-800"
                                >
                                    {{ member.name }}
                                    <button
                                        type="button"
                                        class="grid size-6 cursor-pointer place-items-center rounded-full text-ink-400 transition-colors hover:bg-ink-200 hover:text-ink-700"
                                        :aria-label="`Hapus ${member.name} dari situs ini`"
                                        @click="removeMember(member.id)"
                                    >
                                        <X class="size-3.5" aria-hidden="true" />
                                    </button>
                                </li>
                            </ul>
                        </FormField>

                        <div class="flex justify-end gap-2">
                            <AppButton variant="secondary" @click="isOpen = false">Batal</AppButton>
                            <AppButton type="submit" :is-loading="isSaving">
                                {{ isSaving ? 'Menyimpan…' : isEditing ? 'Simpan perubahan' : 'Buat situs' }}
                            </AppButton>
                        </div>
                    </div>
                </form>
            </DialogContent>
        </DialogPortal>
    </DialogRoot>
</template>

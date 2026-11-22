<script setup>
import { computed, ref, watch } from 'vue';
import { FolderOpen } from 'lucide-vue-next';
import AppButton from '@/components/AppButton.vue';
import SitePicker from '@/components/SitePicker.vue';
import http from '@/lib/http';
import { getErrorMessage, getFieldErrors } from '@/lib/apiErrors';
import { useToast } from '@/composables/useToast';

const props = defineProps({
    domain: { type: Object, required: true },
    // Hanya superadmin yang memindahkan link antarsitus; member cukup melihat situsnya.
    canMove: { type: Boolean, default: false },
});

const emit = defineEmits(['updated']);

const toast = useToast();
const selectedSite = ref(null);
const isSaving = ref(false);

watch(
    () => props.domain.site?.id ?? null,
    () => {
        selectedSite.value = props.domain.site ? { ...props.domain.site } : null;
    },
    { immediate: true },
);

const isChanged = computed(() => (selectedSite.value?.id ?? null) !== (props.domain.site?.id ?? null));

async function save() {
    isSaving.value = true;

    try {
        const response = await http.put(`/domains/${props.domain.id}/site`, { site_id: selectedSite.value?.id ?? null });
        emit('updated', response.data.data);
        toast.success(response.data.message);
    } catch (error) {
        toast.error('Situs link gagal diubah', getFieldErrors(error).site_id ?? getErrorMessage(error));
    } finally {
        isSaving.value = false;
    }
}
</script>

<template>
    <section class="rounded-3xl border border-ink-200/70 bg-surface p-6" aria-labelledby="domain-site-heading">
        <div class="flex items-start gap-3">
            <span class="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-100 text-brand-700">
                <FolderOpen class="size-4" aria-hidden="true" />
            </span>
            <div class="min-w-0">
                <h2 id="domain-site-heading" class="font-display text-lg font-semibold text-ink-900">Situs</h2>
                <p class="mt-1 text-sm text-ink-500">
                    <template v-if="domain.site">
                        Link ini ada di <span class="font-medium text-ink-800">{{ domain.site.name }}</span>. Semua member
                        situs itu bisa mengelolanya.
                    </template>
                    <template v-else>Belum masuk situs mana pun; hanya pemiliknya yang mengelola link ini.</template>
                </p>
            </div>
        </div>

        <form v-if="canMove" class="mt-5 flex flex-col gap-3" novalidate @submit.prevent="save">
            <span id="domain-site-picker-label" class="sr-only">Pindahkan ke situs</span>
            <SitePicker
                v-model="selectedSite"
                tone="light"
                label-id="domain-site-picker-label"
                placeholder="Tanpa situs"
                is-clearable
            />
            <AppButton type="submit" variant="secondary" :is-loading="isSaving" :is-disabled="!isChanged">
                {{ isSaving ? 'Menyimpan…' : 'Pindahkan' }}
            </AppButton>
        </form>
    </section>
</template>

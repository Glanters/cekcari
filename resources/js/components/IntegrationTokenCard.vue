<script setup>
import { computed, onMounted, ref } from 'vue';
import { Check, Copy, KeyRound, PlugZap } from 'lucide-vue-next';
import AppButton from '@/components/AppButton.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import http from '@/lib/http';
import { getErrorMessage } from '@/lib/apiErrors';
import { useToast } from '@/composables/useToast';

const toast = useToast();
const info = ref(null);
const isLoading = ref(true);
const isIssuing = ref(false);
const isRevoking = ref(false);
const isConfirmRotateOpen = ref(false);
const isConfirmRevokeOpen = ref(false);
// Token lengkap hanya ada di memori halaman ini setelah dibuat; muat ulang halaman menghapusnya.
const freshToken = ref('');
const hasCopied = ref(false);

const createdAtLabel = computed(() =>
    info.value?.created_at
        ? new Date(info.value.created_at).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
        : '',
);

async function loadInfo() {
    isLoading.value = true;

    try {
        const response = await http.get('/integration-token');
        info.value = response.data.data;
    } catch (error) {
        toast.error('Token integrasi gagal dimuat', getErrorMessage(error));
    } finally {
        isLoading.value = false;
    }
}

async function issueToken() {
    isIssuing.value = true;

    try {
        const response = await http.post('/integration-token');
        const { token, ...rest } = response.data.data;
        info.value = rest;
        freshToken.value = token;
        hasCopied.value = false;
        isConfirmRotateOpen.value = false;
        toast.success(response.data.message);
    } catch (error) {
        toast.error('Token gagal dibuat', getErrorMessage(error));
    } finally {
        isIssuing.value = false;
    }
}

// Membuat token baru memutus aplikasi yang memakai token lama, jadi dikonfirmasi dulu.
function handleIssue() {
    if (info.value?.has_token) {
        isConfirmRotateOpen.value = true;
    } else {
        issueToken();
    }
}

async function revokeToken() {
    isRevoking.value = true;

    try {
        const response = await http.delete('/integration-token');
        info.value = response.data.data;
        freshToken.value = '';
        isConfirmRevokeOpen.value = false;
        toast.success(response.data.message);
    } catch (error) {
        toast.error('Token gagal dicabut', getErrorMessage(error));
    } finally {
        isRevoking.value = false;
    }
}

async function copyToken() {
    try {
        await navigator.clipboard.writeText(freshToken.value);
        hasCopied.value = true;
    } catch {
        toast.error('Token gagal disalin', 'Pilih tokennya lalu salin secara manual.');
    }
}

onMounted(loadInfo);
</script>

<template>
    <section class="rounded-3xl border border-ink-200/70 bg-surface p-6" aria-labelledby="integration-token-heading">
        <div class="flex items-start gap-3">
            <span
                class="grid size-9 shrink-0 place-items-center rounded-xl"
                :class="info?.has_token ? 'bg-success-50 text-success-700' : 'bg-ink-100 text-ink-500'"
            >
                <PlugZap class="size-4" aria-hidden="true" />
            </span>
            <div class="min-w-0 flex-1">
                <h2 id="integration-token-heading" class="font-display text-lg font-semibold text-ink-900">Token integrasi</h2>
                <p class="mt-1 text-sm text-ink-600">
                    Dipakai aplikasi Aduan untuk membaca daftar link carikan.id lalu memantaunya di Nawala dan aduankonten.
                    Token hanya bisa membaca daftar link, tidak bisa mengubah apa pun.
                </p>
            </div>
        </div>

        <div v-if="isLoading && info === null" class="mt-5 h-12 animate-pulse rounded-2xl bg-ink-50" aria-busy="true" />

        <template v-else-if="info">
            <p class="mt-5 rounded-2xl bg-ink-50 px-4 py-3 text-sm text-ink-600">
                <template v-if="info.has_token">
                    Token aktif, berakhiran <span class="font-mono font-medium text-ink-900">…{{ info.hint }}</span>
                    <span class="text-ink-500"> · dibuat {{ createdAtLabel }}</span>
                </template>
                <template v-else>Belum ada token. Integrasi mati sampai token dibuat.</template>
            </p>

            <div
                v-if="freshToken"
                class="mt-4 rounded-2xl border border-warning-600/30 bg-warning-50 p-4"
                role="status"
            >
                <p class="flex items-start gap-2 text-sm text-warning-700">
                    <KeyRound class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    Salin token ini sekarang dan tempel di aplikasi Aduan (Pengaturan Nawala → Koneksi carikan.id). Token tidak akan
                    ditampilkan lagi.
                </p>
                <div class="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <code
                        class="min-w-0 flex-1 rounded-xl border border-ink-200 bg-surface px-3 py-2 font-mono text-sm break-all text-ink-900 select-all"
                    >{{ freshToken }}</code>
                    <AppButton variant="secondary" size="sm" @click="copyToken">
                        <Check v-if="hasCopied" class="size-4" aria-hidden="true" />
                        <Copy v-else class="size-4" aria-hidden="true" />
                        {{ hasCopied ? 'Tersalin' : 'Salin' }}
                    </AppButton>
                </div>
            </div>

            <div class="mt-5 flex flex-wrap gap-2">
                <AppButton :is-loading="isIssuing" @click="handleIssue">
                    {{ info.has_token ? 'Buat token baru' : 'Buat token' }}
                </AppButton>
                <AppButton v-if="info.has_token" variant="secondary" @click="isConfirmRevokeOpen = true">Cabut token</AppButton>
            </div>
        </template>

        <ConfirmDialog
            v-model:open="isConfirmRotateOpen"
            title="Buat token baru?"
            description="Token lama langsung tidak berlaku. Aplikasi Aduan berhenti menarik link sampai token baru ditempel di sana."
            confirm-label="Ya, buat token baru"
            :is-processing="isIssuing"
            @confirm="issueToken"
        />
        <ConfirmDialog
            v-model:open="isConfirmRevokeOpen"
            title="Cabut token integrasi?"
            description="Aplikasi Aduan tidak bisa lagi membaca daftar link carikan.id. Link yang sudah dipantau di Aduan tetap ada."
            confirm-label="Ya, cabut token"
            :is-processing="isRevoking"
            @confirm="revokeToken"
        />
    </section>
</template>

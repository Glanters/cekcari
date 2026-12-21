<script setup>
import { ref, watch } from 'vue';
import { useForm } from 'vee-validate';
import {
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogOverlay,
    DialogPortal,
    DialogRoot,
    DialogTitle,
} from 'reka-ui';
import { CircleAlert, X } from 'lucide-vue-next';
import AppButton from '@/components/AppButton.vue';
import AppInput from '@/components/AppInput.vue';
import http from '@/lib/http';
import { getErrorMessage, getFieldErrors } from '@/lib/apiErrors';
import { isRequired } from '@/lib/validators';
import { useToast } from '@/composables/useToast';

const isOpen = defineModel('open', { type: Boolean, default: false });

const toast = useToast();
// Server hanya memberi tahu token sudah terisi atau belum, tidak pernah mengirim isinya.
const hasBotToken = ref(false);
const isLoading = ref(false);
const loadError = ref('');
const isSendingTest = ref(false);
const isRemoving = ref(false);

const { defineField, errors, handleSubmit, isSubmitting, meta, resetForm, setErrors } = useForm({
    validationSchema: {
        bot_token: (value) => hasBotToken.value || isRequired('Token bot')(value),
        chat_id: isRequired('ID chat'),
    },
    initialValues: { bot_token: '', chat_id: '' },
});

const [botToken] = defineField('bot_token');
const [chatId] = defineField('chat_id');

function applySettings(settings) {
    hasBotToken.value = settings.has_bot_token;
    resetForm({ values: { bot_token: '', chat_id: settings.chat_id } });
}

async function loadSettings() {
    isLoading.value = true;
    loadError.value = '';

    try {
        const response = await http.get('/telegram-settings');
        applySettings(response.data.data);
    } catch (error) {
        loadError.value = getErrorMessage(error);
    } finally {
        isLoading.value = false;
    }
}

watch(isOpen, (isOpening) => {
    if (isOpening) {
        loadSettings();
    }
});

const save = handleSubmit(async (values) => {
    try {
        const response = await http.put('/telegram-settings', values);
        applySettings(response.data.data);
        toast.success(response.data.message, 'Kirim pesan uji untuk memastikan bot tersambung.');
    } catch (error) {
        setErrors(getFieldErrors(error));

        if (error.response?.status !== 422) {
            toast.error('Pengaturan gagal disimpan', getErrorMessage(error));
        }
    }
});

async function sendTestMessage() {
    isSendingTest.value = true;

    try {
        const response = await http.post('/telegram-settings/test-messages');
        toast.success(response.data.message, 'Periksa chat Telegram tujuan.');
    } catch (error) {
        toast.error('Pesan uji tidak terkirim', getErrorMessage(error));
    } finally {
        isSendingTest.value = false;
    }
}

async function removeSettings() {
    isRemoving.value = true;

    try {
        const response = await http.delete('/telegram-settings');
        applySettings(response.data.data);
        toast.success(response.data.message);
    } catch (error) {
        toast.error('Notifikasi gagal dimatikan', getErrorMessage(error));
    } finally {
        isRemoving.value = false;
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
                <div class="flex items-start gap-4 border-b border-ink-200/70 bg-surface p-5 sm:p-6">
                    <div class="min-w-0 flex-1">
                        <DialogTitle class="font-display text-lg font-semibold text-ink-950">Notifikasi Telegram</DialogTitle>
                        <DialogDescription class="mt-1 text-sm text-ink-500">
                            Bot mengirim pesan saat ada link yang baru terkena aduan.
                        </DialogDescription>
                    </div>
                    <DialogClose
                        class="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-700"
                        aria-label="Tutup"
                    >
                        <X class="size-4" />
                    </DialogClose>
                </div>

                <div v-if="isLoading" class="p-5 sm:p-6" aria-busy="true">
                    <div class="h-40 animate-pulse rounded-2xl bg-ink-100" />
                </div>

                <div v-else-if="loadError" class="flex flex-col items-start gap-4 p-5 sm:p-6">
                    <p class="flex items-start gap-2 text-sm text-danger-700" role="alert">
                        <CircleAlert class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                        {{ loadError }}
                    </p>
                    <AppButton variant="secondary" @click="loadSettings">Coba lagi</AppButton>
                </div>

                <form v-else class="flex flex-col gap-5 p-5 sm:p-6" novalidate @submit.prevent="save">
                    <AppInput
                        v-model="botToken"
                        field-id="telegram-bot-token"
                        type="password"
                        label="Token bot"
                        autocomplete="new-password"
                        :placeholder="hasBotToken ? 'Token sudah tersimpan' : '123456789:AA…'"
                        :hint="hasBotToken ? 'Kosongkan untuk tetap memakai token yang tersimpan.' : 'Buat bot lewat @BotFather, lalu salin tokennya ke sini.'"
                        :error="errors.bot_token"
                    />
                    <AppInput
                        v-model="chatId"
                        field-id="telegram-chat-id"
                        label="ID chat tujuan"
                        placeholder="-1001234567890"
                        hint="ID grup atau akun penerima, atau @namakanal. Tambahkan bot ke grupnya lebih dulu."
                        :error="errors.chat_id"
                    />

                    <div class="flex flex-wrap items-center gap-2">
                        <template v-if="hasBotToken">
                            <!-- Pesan uji memakai pengaturan tersimpan, jadi perubahan harus disimpan lebih dulu. -->
                            <AppButton
                                variant="secondary"
                                :is-loading="isSendingTest"
                                :is-disabled="meta.dirty"
                                @click="sendTestMessage"
                            >
                                Kirim pesan uji
                            </AppButton>
                            <AppButton variant="ghost" :is-loading="isRemoving" @click="removeSettings">Matikan</AppButton>
                        </template>
                        <AppButton type="submit" class="ml-auto" :is-loading="isSubmitting">
                            {{ isSubmitting ? 'Menyimpan…' : 'Simpan' }}
                        </AppButton>
                    </div>
                </form>
            </DialogContent>
        </DialogPortal>
    </DialogRoot>
</template>

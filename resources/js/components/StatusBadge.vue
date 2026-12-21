<script setup>
import { computed } from 'vue';
import AppBadge from '@/components/AppBadge.vue';

const props = defineProps({
    status: {
        type: String,
        required: true,
        validator: (value) => ['pending', 'crawling', 'done', 'failed', 'redirected', 'bot_blocked'].includes(value),
    },
    // Domain terdaftar di Nawala: lencana ini menggantikan status crawl karena itu yang paling penting bagi pemilik.
    isBlocked: { type: Boolean, default: false },
});

const STATUS_DISPLAY = {
    pending: { label: 'Antre diproses', tone: 'neutral' },
    crawling: { label: 'Sedang membaca situs', tone: 'brand' },
    done: { label: 'Selesai', tone: 'success' },
    failed: { label: 'Gagal dibaca', tone: 'danger' },
    redirected: { label: 'Dialihkan', tone: 'warning' },
    bot_blocked: { label: 'Menolak bot', tone: 'warning' },
};

const NAWALA_DISPLAY = { label: 'Nawala', tone: 'danger' };

const display = computed(() => (props.isBlocked ? NAWALA_DISPLAY : STATUS_DISPLAY[props.status]));
</script>

<template>
    <AppBadge :tone="display.tone">{{ display.label }}</AppBadge>
</template>

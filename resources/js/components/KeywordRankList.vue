<script setup>
import { computed } from 'vue';

const props = defineProps({
    // { keyword, searches, unmatched_searches }, sudah diurutkan server dari yang terbanyak.
    items: { type: Array, required: true },
    valueKey: { type: String, default: 'searches' },
    emptyText: { type: String, required: true },
    barClass: { type: String, default: 'text-brand-400' },
});

// Batang terpanjang milik kata kunci peringkat pertama; yang lain sebanding dengannya.
const maxValue = computed(() => Math.max(1, ...props.items.map((item) => item[props.valueKey])));

const formatNumber = (value) => Number(value ?? 0).toLocaleString('id-ID');
</script>

<template>
    <ol v-if="items.length" class="divide-y divide-ink-200/70">
        <li v-for="(item, index) in items" :key="item.keyword" class="flex items-center gap-3 py-2.5 break-inside-avoid">
            <span class="w-5 shrink-0 text-right font-mono text-xs text-ink-400 tabular-nums">{{ index + 1 }}</span>
            <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-medium text-ink-900" :title="item.keyword">{{ item.keyword }}</p>
                <svg class="mt-1.5 h-1 w-full print-exact" :class="barClass" aria-hidden="true">
                    <rect width="100%" height="100%" rx="2" class="fill-ink-100" />
                    <rect :width="`${(item[valueKey] / maxValue) * 100}%`" height="100%" rx="2" fill="currentColor" />
                </svg>
            </div>
            <span class="shrink-0 font-mono text-sm font-semibold text-ink-900 tabular-nums">{{ formatNumber(item[valueKey]) }}</span>
        </li>
    </ol>
    <p v-else class="py-8 text-center text-sm text-ink-500">{{ emptyText }}</p>
</template>

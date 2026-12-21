<script setup>
defineProps({
    tone: {
        type: String,
        default: 'neutral',
        validator: (value) => ['neutral', 'brand', 'success', 'warning', 'danger'].includes(value),
    },
});

const TONE_CLASSES = {
    neutral: 'bg-ink-100 text-ink-700',
    brand: 'bg-brand-50 text-brand-700',
    success: 'bg-success-50 text-success-700',
    warning: 'bg-warning-50 text-warning-700',
    danger: 'bg-danger-50 text-danger-700',
};
</script>

<template>
    <span
        class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap"
        :class="TONE_CLASSES[tone]"
    >
        <span class="size-1.5 rounded-full bg-current" aria-hidden="true" />
        <slot />
    </span>
</template>

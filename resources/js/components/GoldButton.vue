<script setup>
import { LoaderCircle } from 'lucide-vue-next';

defineProps({
    size: { type: String, default: 'md', validator: (value) => ['sm', 'md', 'lg'].includes(value) },
    type: { type: String, default: 'submit' },
    isLoading: { type: Boolean, default: false },
    isDisabled: { type: Boolean, default: false },
    // Diisi untuk tautan biasa (mis. unduhan berkas) yang tampil sama dengan tombol emas.
    href: { type: String, default: null },
});

const SIZE_CLASSES = {
    sm: 'h-9 px-4 text-sm',
    md: 'h-11 px-5 text-sm sm:text-base',
    lg: 'h-12 px-5 text-base sm:h-14 sm:px-7',
};
</script>

<template>
    <component
        :is="href ? 'a' : 'button'"
        :href="href ?? undefined"
        :type="href ? undefined : type"
        :disabled="href ? undefined : isLoading || isDisabled"
        :aria-busy="isLoading"
        class="group/gold inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full bg-brand-300 font-display font-semibold text-ink-950 transition duration-200 hover:bg-brand-200 disabled:cursor-not-allowed disabled:opacity-60 aria-busy:cursor-wait motion-safe:active:scale-95"
        :class="SIZE_CLASSES[size]"
    >
        <LoaderCircle v-if="isLoading" class="size-4 animate-spin" aria-hidden="true" />
        <slot />
    </component>
</template>

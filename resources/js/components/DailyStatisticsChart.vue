<script setup>
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import dayjs from 'dayjs';

const props = defineProps({
    // Baris dari GET /statistics/daily-recaps: { date, visitors, visits, clicks, unique_clicks }.
    items: { type: Array, required: true },
    showVisitors: { type: Boolean, default: false },
    // "dark" untuk panel di atas latar grafit, "light" untuk laporan PDF di atas kertas putih.
    tone: { type: String, default: 'dark', validator: (value) => ['dark', 'light'].includes(value) },
    // Laporan cetak tidak memakai animasi, supaya grafik sudah utuh saat jendela cetak dibuka.
    isStatic: { type: Boolean, default: false },
});

const emit = defineEmits(['rendered']);

const TONE_COLORS = {
    dark: { bar: 'brand-300', line: 'ink-100', text: 'ink-400', grid: 'ink-800' },
    light: { bar: 'brand-400', line: 'ink-800', text: 'ink-500', grid: 'ink-200' },
};

const container = ref(null);
const chart = shallowRef(null);
let isUnmounted = false;

// Warna diambil dari token tema di app.css supaya grafik ikut identitas grafit + emas tanpa nilai warna sendiri.
function themeColor(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim();
}

const formatNumber = (value) => Number(value ?? 0).toLocaleString('id-ID');

// Label sumbu ditipiskan bila hari terlalu banyak, supaya tanggal tidak saling bertumpuk (lebih sedikit di ponsel).
const MAX_AXIS_LABELS = 10;
const MAX_AXIS_LABELS_MOBILE = 4;
const MOBILE_BREAKPOINT = 640;

function seriesOf(items) {
    const series = [{ name: 'Klik ke situs', type: 'bar', data: items.map((item) => item.clicks) }];

    if (props.showVisitors) {
        series.push({ name: 'Pengunjung', type: 'line', data: items.map((item) => item.visitors) });
    }

    return series;
}

function optionsOf(items) {
    const tone = TONE_COLORS[props.tone];
    const muted = themeColor(tone.text);
    const isLongPeriod = items.length > 45;
    const isAnimated = !props.isStatic && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    return {
        chart: {
            type: 'line',
            height: 280,
            fontFamily: 'inherit',
            foreColor: muted,
            background: 'transparent',
            toolbar: { show: false },
            zoom: { enabled: false },
            animations: { enabled: isAnimated, speed: 400 },
        },
        theme: { mode: props.tone },
        series: seriesOf(items),
        colors: [themeColor(tone.bar), themeColor(tone.line)],
        fill: { opacity: 1 },
        plotOptions: { bar: { columnWidth: isLongPeriod ? '80%' : '55%', borderRadius: 3, borderRadiusApplication: 'end' } },
        // monotoneCubic tidak melengkung melewati titik data, jadi garis tidak menampilkan angka yang tidak ada.
        stroke: { width: props.showVisitors ? [0, 2] : [0], curve: 'monotoneCubic' },
        markers: { size: props.showVisitors && !isLongPeriod ? [0, 3] : 0, strokeWidth: 0, hover: { size: 5 } },
        dataLabels: { enabled: false },
        grid: { borderColor: themeColor(tone.grid), strokeDashArray: 3, padding: { left: 8, right: 8 } },
        // Legenda ApexCharts berupa HTML di dalam SVG (foreignObject) yang membuat cetak PDF di Chrome kosong,
        // jadi grafik cetak memakai legenda HTML biasa di luar grafik (lihat template).
        legend: { show: props.showVisitors && !props.isStatic, position: 'top', horizontalAlign: 'left', fontSize: '13px', labels: { colors: muted } },
        xaxis: {
            type: 'category',
            categories: items.map((item) => item.date),
            tickAmount: items.length > MAX_AXIS_LABELS ? MAX_AXIS_LABELS : undefined,
            labels: { rotate: 0, hideOverlappingLabels: true, formatter: (date) => dayjs(date).format('D MMM') },
            axisBorder: { show: false },
            axisTicks: { show: false },
            tooltip: { enabled: false },
        },
        yaxis: { min: 0, forceNiceScale: true, labels: { formatter: (value) => formatNumber(Math.round(value)) } },
        responsive: [
            {
                breakpoint: MOBILE_BREAKPOINT,
                options: { xaxis: { tickAmount: items.length > MAX_AXIS_LABELS_MOBILE ? MAX_AXIS_LABELS_MOBILE : undefined } },
            },
        ],
        tooltip: {
            theme: props.tone,
            shared: true,
            intersect: false,
            x: { formatter: (_value, { dataPointIndex }) => dayjs(items[dataPointIndex]?.date).format('dddd, D MMMM YYYY') },
            y: { formatter: (value) => formatNumber(value) },
        },
    };
}

onMounted(async () => {
    // ApexCharts cukup besar, jadi baru dimuat ketika halaman statistik dibuka.
    const { default: ApexCharts } = await import('apexcharts');

    if (isUnmounted) {
        return;
    }

    chart.value = new ApexCharts(container.value, optionsOf(props.items));
    await chart.value.render();
    emit('rendered');
});

watch(
    () => [props.items, props.showVisitors],
    () => chart.value?.updateOptions(optionsOf(props.items), true, true),
);

onBeforeUnmount(() => {
    isUnmounted = true;
    chart.value?.destroy();
});
</script>

<template>
    <div>
        <ul v-if="isStatic" class="flex flex-wrap gap-x-5 gap-y-1 px-2 pt-1 text-xs text-ink-600" aria-hidden="true">
            <li class="flex items-center gap-1.5">
                <span class="size-2.5 rounded-sm bg-brand-400 print-exact" />
                Klik ke situs
            </li>
            <li v-if="showVisitors" class="flex items-center gap-1.5">
                <span class="h-0.5 w-4 rounded-full bg-ink-800 print-exact" />
                Pengunjung
            </li>
        </ul>
        <div ref="container" class="min-h-72" role="img" :aria-label="showVisitors ? 'Grafik klik dan pengunjung per hari' : 'Grafik klik per hari'" />
    </div>
</template>

import vine from '@vinejs/vine'
import {
    MAX_PERIOD_DAYS,
    STATISTICS_RANGES,
    parseCalendarDate,
    today,
} from '#services/StatisticsService'
import { APP_EVENTS } from '#services/VisitTracker'
import { localizedMessages } from '#validators/localizedMessages'

// Dikirim browser pengunjung lewat navigator.sendBeacon; ID pengunjung berupa UUID acak.
export const trackVisitValidator = vine.create({
    visitor_id: vine.string().uuid(),
})

export const trackClickValidator = vine.create({
    visitor_id: vine.string().uuid(),
    domain_id: vine.number().withoutDecimals().min(1),
})

// Dikirim aplikasi terpasang (PWA): saat dipasang ke layar utama dan saat dibuka dari ikonnya.
export const trackAppEventValidator = vine.create({
    visitor_id: vine.string().uuid(),
    event: vine.enum(APP_EVENTS),
})

// "Hari ini" mengikuti jam Indonesia, jadi tidak memakai aturan tanggal bawaan VineJS yang memakai jam server.
const calendarDate = vine.createRule((value, _options, field) => {
    const date = parseCalendarDate(String(value))

    if (!date) {
        field.report('Isi dengan tanggal yang benar (tahun-bulan-tanggal).', 'calendarDate', field)
        return
    }

    if (date > today()) {
        field.report('Tanggal tidak boleh melewati hari ini.', 'calendarDate', field)
    }
})

const periodEnd = vine.createRule((value, _options, field) => {
    const from = parseCalendarDate(String(field.parent.from ?? ''))
    const to = parseCalendarDate(String(value))

    if (!from || !to) {
        return
    }

    if (to < from) {
        field.report('Tanggal akhir tidak boleh sebelum tanggal awal.', 'periodEnd', field)
        return
    }

    if (to.diff(from, 'days').days + 1 > MAX_PERIOD_DAYS) {
        field.report(`Pilih paling lama ${MAX_PERIOD_DAYS} hari.`, 'periodEnd', field)
    }
})

/**
 * from dan to (YYYY-MM-DD) dipakai bersama dan menggantikan range.
 */
export const statisticsPeriodValidator = vine.create({
    range: vine.enum(STATISTICS_RANGES).optional(),
    from: vine.string().trim().use(calendarDate()).optional().requiredIfExists('to'),
    to: vine
        .string()
        .trim()
        .use(calendarDate())
        .use(periodEnd())
        .optional()
        .requiredIfExists('from'),
})

statisticsPeriodValidator.messagesProvider = localizedMessages({
    range: 'rentang waktu',
    from: 'tanggal awal',
    to: 'tanggal akhir',
})

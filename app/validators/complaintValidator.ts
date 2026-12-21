import vine from '@vinejs/vine'
import { COMPLAINT_STATUSES } from '#models/domain'
import { localizedMessages } from '#validators/localizedMessages'

// Saringan tabel Aduan: tiga keadaan cek aduan, ditambah link yang terblokir Nawala.
export const COMPLAINT_FILTERS = [...COMPLAINT_STATUSES, 'unchecked', 'nawala_blocked'] as const

export type ComplaintFilter = (typeof COMPLAINT_FILTERS)[number]

export const complaintIndexValidator = vine.create({
    q: vine.string().trim().maxLength(100).optional(),
    site_id: vine.number().withoutDecimals().min(1).optional(),
    status: vine.enum(COMPLAINT_FILTERS).optional(),
})

complaintIndexValidator.messagesProvider = localizedMessages({
    q: 'kata pencarian',
    site_id: 'situs',
    status: 'status',
})

export const complaintCheckValidator = vine.create({
    status: vine.enum(COMPLAINT_STATUSES),
})

complaintCheckValidator.messagesProvider = localizedMessages({ status: 'hasil cek aduan' })

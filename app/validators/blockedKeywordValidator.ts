import vine from '@vinejs/vine'
import { MIN_PHRASE_CHARACTERS, normalizePhrase } from '#services/blockedKeywords'
import { compactText } from '#support/compactText'
import { localizedMessages } from '#validators/localizedMessages'

// Disimpan dalam bentuk baku agar "Mawar  TOTO" dan "mawar toto" dianggap kata yang sama.
const phraseRule = vine.createRule((value, _options, field) => {
    const normalized = normalizePhrase(String(value))

    if (compactText(normalized).length < MIN_PHRASE_CHARACTERS) {
        field.report(
            `Isi minimal ${MIN_PHRASE_CHARACTERS} huruf atau angka, supaya tidak memblokir terlalu banyak pencarian.`,
            'phrase',
            field
        )

        return
    }

    field.mutate(normalized, field)
})

export const storeBlockedKeywordValidator = vine.create({
    phrase: vine
        .string()
        .trim()
        .maxLength(100)
        .use(phraseRule())
        .unique({ table: 'blocked_keywords', column: 'phrase' }),
})

storeBlockedKeywordValidator.messagesProvider = localizedMessages(
    { phrase: 'kata atau kalimat' },
    { 'phrase.database.unique': 'Kata ini sudah ada di daftar.' }
)

export const blockedKeywordIndexValidator = vine.create({
    q: vine.string().trim().maxLength(100).optional(),
})

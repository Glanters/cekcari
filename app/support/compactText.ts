/**
 * Huruf kecil tanpa spasi dan tanda baca, sehingga "to to", "TO-TO", dan "toto" dianggap sama.
 */
export function compactText(text: string): string {
    return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

// What a person reads before a yes must be all there is. Characters that show nothing, or that reorder the ones around
// them, are written out as their code, such as ⟨U+202E⟩. The joiners that emoji and some scripts are built with stay.
const HIDDEN = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\u034F\u115F\u1160\u17B4\u17B5\u2800\u3164\uFE00-\uFE0F\uFFA0\u{E0100}-\u{E01EF}]/gu
const EMOJI = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F]/u
const JOINING = /^[\p{scx=Arab}\p{scx=Deva}\p{scx=Beng}\p{scx=Guru}\p{scx=Gujr}\p{scx=Orya}\p{scx=Taml}\p{scx=Telu}\p{scx=Knda}\p{scx=Mlym}\p{scx=Sinh}]/u

/** `before` is one character: workerd does not match an emoji class that is anchored to the end of its text. */
function joins(char: string, before: string, after: string) {
  return char === '\u200D' && EMOJI.test(before) && /^\p{Extended_Pictographic}/u.test(after)
    || (char === '\uFE0E' || char === '\uFE0F') && /^\p{Emoji}/u.test(before)
    || /^[\uFE00-\uFE02]/.test(char) && /^\p{Ideographic}/u.test(before)
    || (char === '\u200C' || char === '\u200D') && JOINING.test(before) && /^\p{L}/u.test(after)
}

export const visible = (text: string) => text.replace(HIDDEN, (char: string, at: number) =>
  joins(char, [...text.slice(Math.max(0, at - 2), at)].at(-1) ?? '', text.slice(at + 1, at + 3)) ? char : `⟨U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`)

/** The same inside JSON that a person can save again: written as an escape, the document keeps its meaning. */
export const visibleJson = (json: string) => json.replace(HIDDEN, char =>
  Array.from({ length: char.length }, (_, index) => `\\u${char.charCodeAt(index).toString(16).padStart(4, '0')}`).join(''))

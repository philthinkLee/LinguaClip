import type { Word } from './resegment';
import type { Source } from './clips';
import { clipPath, cutClip, readBinaryFile } from './desktop';
import { locateWord, type LineTimes } from './wordLocation';
export { locateWord, type LineTimes, type WordSpot } from './wordLocation';

const b64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
export const readClipB64 = async (file: string) => b64(await readBinaryFile(await clipPath(file)));

// The word's own sound for an Anki card (base64 m4a), cut like the batch cuts a line.
// Only when its place is exact; anything failing = no word sound, never a stopped card.
export const wordClipB64 = async (src: Source, line: LineTimes, word: string, words: Word[] | null, name: string): Promise<string | undefined> => {
  try {
    const spot = locateWord(line, word, words);
    if (!spot?.exact) return undefined;
    const cut = await cutClip(src.path, Math.max(0, spot.from - src.offset), spot.to - src.offset, name, 'audio');
    return await readClipB64(cut.file);
  } catch (e) {
    console.error(e);
    return undefined;
  }
};

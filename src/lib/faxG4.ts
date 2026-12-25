// One-bit pictures packed the way fax machines do it: CCITT Group 4 (ITU-T
// T.6), which every PDF reader has understood since the first ones. A row is
// written as what differs from the row above, so a page of print takes about
// 40% less than with the usual compression (Flate). Lossless. Pure; tested
// against pdf.js's decoder.

/** Codes for runs of 0 to 63 pixels, then for 64, 128 … 1728. */
const WHITE =
  '00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101 101010 101011 ' +
  '0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010 ' +
  '00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 ' +
  '00000100 00000101 00001010 00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 ' +
  '01011011 01001010 01001011 00110010 00110011 00110100 ' +
  '11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 ' +
  '011010011 011010100 011010101 011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 ' +
  '010011010 011000 010011011';
const BLACK =
  '0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000 0000010111 ' +
  '0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 000011001010 ' +
  '000011001011 000011001100 000011001101 000001101000 000001101001 000001101010 000001101011 000011010010 000011010011 ' +
  '000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 000001010100 ' +
  '000001010101 000001010110 000001010111 000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 ' +
  '000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 ' +
  '000001100111 ' +
  '0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101 ' +
  '0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 0000001110100 0000001110101 ' +
  '0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 ' +
  '0000001100100 0000001100101';
/** Codes for 1792, 1856 … 2560 pixels, the same for both colours. */
const LONG =
  '00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 000000010111 ' +
  '000000011100 000000011101 000000011110 000000011111';

type Code = readonly [bits: number, length: number];
const codes = (list: string): Code[] => list.split(' ').map((c) => [parseInt(c, 2), c.length] as const);
const RUNS: readonly [Code[], Code[]] = [codes(`${WHITE} ${LONG}`), codes(`${BLACK} ${LONG}`)];

/** The next change of colour is this far (-3 to 3) from the one in the row above. */
const VERTICAL = codes('0000010 000010 010 1 011 000011 0000011');
/** The change in the row above has no counterpart here. */
const PASS: Code = [0b0001, 4];
/** Two runs follow, written out. */
const HORIZONTAL: Code = [0b001, 3];
/** The end of the picture: two of these. */
const END: Code = [1, 12];

/**
 * A `w`×`h` picture of one byte a pixel, black below 128 and white from
 * there, as Group 4 data: for a PDF stream with CCITTFaxDecode and
 * { K: -1, Columns: w, Rows: h }.
 */
export function faxG4(bw: Uint8Array, w: number, h: number): Uint8Array {
  let out = new Uint8Array(Math.max(1024, (w * h) >> 6));
  let at = 0;
  let held = 0; // bits not written yet, fewer than 8 between two codes
  let holding = 0;
  const put = ([bits, length]: Code) => {
    held = (held << length) | bits;
    holding += length;
    if (at + 4 > out.length) {
      const more = new Uint8Array(out.length * 2);
      more.set(out);
      out = more;
    }
    while (holding >= 8) { holding -= 8; out[at++] = held >>> holding; }
    held &= (1 << holding) - 1;
  };
  const run = (length: number, colour: 0 | 1) => {
    const table = RUNS[colour];
    for (; length >= 2624; length -= 2560) put(table[103]!);
    if (length >= 64) put(table[63 + (length >> 6)]!);
    put(table[length & 63]!);
  };

  // Where a row changes colour, from an imagined white start: even entries
  // turn black, odd ones white. Its end stands in for all that would follow.
  let above = new Int32Array(w + 4).fill(w);
  let row = new Int32Array(w + 4);
  for (let y = 0; y < h; y++) {
    let n = 0;
    let was = false;
    for (let x = 0, i = y * w; x < w; x++, i++) {
      const black = bw[i]! < 128;
      if (black !== was) { row[n++] = x; was = black; }
    }
    row.fill(w, n);

    let a0 = -1;
    let colour: 0 | 1 = 0;
    let i = 0; // the next change here
    let j = 0; // and the one to compare it with above
    while (a0 < w) {
      while (j > 0 && above[j - 1]! > a0) j--;
      while (above[j]! < w && (above[j]! <= a0 || (j & 1) !== colour)) j++;
      const a1 = row[i]!;
      const b1 = above[j]!;
      const b2 = b1 < w ? above[j + 1]! : w;
      if (b2 < a1) {
        put(PASS);
        a0 = b2;
        continue;
      }
      if (Math.abs(a1 - b1) <= 3) {
        put(VERTICAL[a1 - b1 + 3]!);
        a0 = a1;
        colour = colour ? 0 : 1;
        i++;
        continue;
      }
      const a2 = a1 < w ? row[i + 1]! : w;
      put(HORIZONTAL);
      run(a1 - Math.max(a0, 0), colour);
      run(a2 - a1, colour ? 0 : 1);
      a0 = a2;
      i += 2;
    }
    [above, row] = [row, above];
  }
  put(END);
  put(END);
  if (holding) put([0, 8 - holding]);
  return out.slice(0, at);
}

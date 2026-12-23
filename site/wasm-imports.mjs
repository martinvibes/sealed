// Where each import sits in a WebAssembly file, byte by byte. The browser's engine lists the imports but not their
// positions, and the page needs the positions to light up the bytes that let a contract replace its own code.
// Format: https://webassembly.github.io/spec/core/binary/modules.html#import-section
const MAGIC = [0x00, 0x61, 0x73, 0x6d];
const IMPORT_SECTION = 2;
const FUNCTION = 0; // the only kind of import a Soroban contract has

/** @returns {{ name: string, start: number, end: number }[]} `name` as "module.function"; [] when there is nothing to read. */
export function importsIn(bytes) {
  let at = 0;
  const number = () => {
    let value = 0;
    for (let shift = 0; shift < 35; shift += 7) {
      if (at >= bytes.length) throw new RangeError("the code ends too early");
      const byte = bytes[at++];
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return value;
    }
    throw new RangeError("a number is too long");
  };
  const text = () => {
    const length = number();
    if (at + length > bytes.length) throw new RangeError("the code ends too early");
    return new TextDecoder().decode(bytes.subarray(at, (at += length)));
  };

  if (!MAGIC.every((byte, index) => bytes[index] === byte)) return [];
  const found = [];
  try {
    at = 8; // after the magic number and the version
    while (at < bytes.length) {
      const section = bytes[at++];
      const size = number();
      if (section !== IMPORT_SECTION) {
        at += size;
        continue;
      }
      for (let left = number(); left > 0; left--) {
        const start = at;
        const name = `${text()}.${text()}`;
        if (bytes[at++] !== FUNCTION) return found;
        number(); // the function's type
        found.push({ name, start, end: at });
      }
      return found;
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return found;
}

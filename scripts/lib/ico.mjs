// Writes a Windows icon file (.ico) from PNG images, one per size. Windows Vista and newer read PNG images inside an
// .ico at every size, so nothing needs converting to bitmaps: the file is a short header, one 16-byte entry per
// image, then the PNGs themselves.
//
//   header  reserved (0), type (1: icon), count                                          6 bytes, little-endian
//   entry   width, height (0 means 256), colours (0), reserved (0), planes (1), bits per pixel (32),
//           the image's length, where it starts in the file                              16 bytes each

/** The sizes Windows asks an app's icon for: the taskbar, Start, File Explorer's views and Alt+Tab, at every display scale. */
export const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];

/**
 * @param {{size: number, png: Buffer}[]} images  square PNGs, 1 to 256 pixels
 * @returns {Buffer}
 */
export function encodeIco(images) {
  if (!images.length) throw new Error('An icon needs at least one image.');
  const sorted = [...images].sort((a, b) => a.size - b.size);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sorted.length, 4);
  const entries = [];
  let offset = 6 + 16 * sorted.length;
  for (const { size, png } of sorted) {
    if (!Number.isInteger(size) || size < 1 || size > 256) throw new Error(`${size} is not a size an icon can hold (1 to 256).`);
    if (png.readUInt32BE(0) !== 0x89504e47) throw new Error(`The ${size} px image is not a PNG.`);
    const e = Buffer.alloc(16);
    e.writeUInt8(size === 256 ? 0 : size, 0);
    e.writeUInt8(size === 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    entries.push(e);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...sorted.map((i) => i.png)]);
}

/** Reads an .ico back: its images' sizes, lengths and where each starts. For checking what encodeIco wrote. */
export function readIco(buf) {
  if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) throw new Error('Not an icon file.');
  return Array.from({ length: buf.readUInt16LE(4) }, (_, i) => {
    const at = 6 + 16 * i;
    return { size: buf.readUInt8(at) || 256, bits: buf.readUInt16LE(at + 6), length: buf.readUInt32LE(at + 8), offset: buf.readUInt32LE(at + 12) };
  });
}

/**
 * ZIP adapter (§28): writes a ZIP archive in memory, a file at a time, with
 * fflate. Files that are compressed already (images, PDFs, archives) are
 * stored as they are; the rest is deflated. No ZIP64: keep archives under
 * 4 GB and 65,535 files (data exports cut parts far below both).
 */
import "server-only";

import { Zip, ZipDeflate, ZipPassThrough } from "fflate";

export class ZipWriter {
  private readonly chunks: Uint8Array[] = [];
  private written = 0;
  private count = 0;
  private finished: Uint8Array | null = null;
  private failure: Error | null = null;
  private readonly zip = new Zip((error, data) => {
    if (error) {
      this.failure = error;
      return;
    }
    this.chunks.push(data);
    this.written += data.length;
  });

  /** Bytes written so far: the files added, compressed, without the closing directory. */
  get size(): number {
    return this.written;
  }

  /** Files added. */
  get files(): number {
    return this.count;
  }

  add(name: string, data: Uint8Array, { compress = true }: { compress?: boolean } = {}): void {
    if (this.finished) throw new Error("The ZIP file is already finished.");
    const entry = compress ? new ZipDeflate(name, { level: 6 }) : new ZipPassThrough(name);
    this.zip.add(entry);
    entry.push(data, true);
    this.count += 1;
    if (this.failure) throw this.failure;
  }

  /** The whole archive. Nothing can be added afterwards. */
  finish(): Uint8Array {
    if (this.finished) return this.finished;
    this.zip.end();
    if (this.failure) throw this.failure;
    const out = new Uint8Array(this.written);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    this.chunks.length = 0;
    this.finished = out;
    return out;
  }
}

const COMPRESSED =
  /^(image\/(?!svg|bmp|tiff)|video\/|audio\/)|^application\/(pdf|zip|gzip|x-7z-compressed|vnd\.openxmlformats)/;

/** Deflating files of this type gains next to nothing. */
export function isCompressedType(mime: string): boolean {
  return COMPRESSED.test(mime.toLowerCase());
}

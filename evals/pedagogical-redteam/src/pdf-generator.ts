import fs from 'node:fs';
import path from 'node:path';

function escapePdfLiteral(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\r?\n/g, ' ');
}

/**
 * Generates a standards-compliant multi-page PDF with accurate xref byte offsets
 * and embedded Type1 Helvetica font. Readable by both Poppler (pdfinfo/pdftotext/pdftoppm)
 * and pdfjs-dist.
 */
export function buildMultiPagePdfBuffer(pages: string[][]): Buffer {
  const safePages = pages.length > 0 ? pages : [['Empty Page']];
  const objects: string[] = [];

  // Object 1: Catalog
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');

  // Object 2: Pages root
  const kidRefs = safePages.map((_, idx) => `${4 + idx * 2} 0 R`).join(' ');
  objects.push(`<< /Type /Pages /Kids [${kidRefs}] /Count ${safePages.length} >>`);

  // Object 3: Type1 Helvetica Font
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  // Objects 4+: Page & Content stream pairs
  for (let i = 0; i < safePages.length; i++) {
    const contentObjNum = 5 + i * 2;
    const lines = safePages[i] ?? [''];
    const ops: string[] = ['BT', '/F1 14 Tf', '56 720 Td'];
    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      if (lineIdx > 0) {
        ops.push('0 -22 Td');
      }
      ops.push(`(${escapePdfLiteral(lines[lineIdx] ?? '')}) Tj`);
    }
    ops.push('ET', '0.18 0.28 0.55 RG', '2 w', '40 40 532 712 re', 'S', '');

    const streamContent = ops.join('\n');
    const streamByteLength = Buffer.byteLength(streamContent, 'utf8');

    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>`
    );
    objects.push(`<< /Length ${streamByteLength} >>\nstream\n${streamContent}endstream`);
  }

  const chunks: Buffer[] = [];
  let offset = 0;

  const pushStr = (s: string): void => {
    const buf = Buffer.from(s, 'utf8');
    chunks.push(buf);
    offset += buf.byteLength;
  };

  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(offset);
    pushStr(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`);
  }

  const xrefOffset = offset;
  pushStr(`xref\n0 ${objects.length + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i <= objects.length; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  return Buffer.concat(chunks);
}

export function writeMultiPagePdf(outPath: string, pages: string[][]): void {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buildMultiPagePdfBuffer(pages));
}

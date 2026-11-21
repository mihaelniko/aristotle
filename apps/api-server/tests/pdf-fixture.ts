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
 * Writes a standards-compliant minimal multi-page PDF (defaulting to 2 pages)
 * with accurate byte offsets in the xref table and embedded Type1 Helvetica font,
 * suitable for testing with Poppler's pdfinfo, pdftotext, and pdftoppm.
 */
export function writeMinimalTwoPagePdf(outPath: string, pageTexts: string[]): void {
  const texts = pageTexts.length > 0 ? pageTexts : ['Page 1', 'Page 2'];
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const objects: string[] = [];

  // Object 1: Catalog
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');

  // Object 2: Pages root
  const kidRefs = texts.map((_, idx) => `${4 + idx * 2} 0 R`).join(' ');
  objects.push(`<< /Type /Pages /Kids [${kidRefs}] /Count ${texts.length} >>`);

  // Object 3: Font (Helvetica Type1)
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  // Objects 4+: Page & Content stream pairs
  for (let i = 0; i < texts.length; i++) {
    const contentObjNum = 5 + i * 2;
    const escaped = escapePdfLiteral(texts[i] ?? '');
    const streamContent = [
      'BT',
      '/F1 24 Tf',
      '72 700 Td',
      `(${escaped}) Tj`,
      'ET',
      '0.15 0.25 0.55 RG',
      '3 w',
      '48 48 516 696 re',
      'S',
      '72 660 m 540 660 l S',
      '72 350 m 540 350 l S',
      '',
    ].join('\n');

    const streamByteLength = Buffer.byteLength(streamContent, 'utf8');

    // Page object
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>`
    );

    // Content stream object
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
    const objNum = i + 1;
    pushStr(`${objNum} 0 obj\n${objects[i]}\nendobj\n`);
  }

  const xrefOffset = offset;
  pushStr(`xref\n0 ${objects.length + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i <= objects.length; i++) {
    const padded = String(offsets[i]).padStart(10, '0');
    pushStr(`${padded} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  fs.writeFileSync(outPath, Buffer.concat(chunks));
}

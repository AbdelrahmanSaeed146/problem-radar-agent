/**
 * CV text extraction.
 *
 * Turns an uploaded CV (PDF / DOCX / plain text) into raw text for the AI
 * matcher. PDF uses `pdf-parse`, DOCX uses `mammoth`; both are loaded via
 * createRequire so the CJS libraries need no type declarations and pdf-parse's
 * debug path never triggers. Text/markdown are decoded directly.
 */
import { createRequire } from 'node:module';
import { extname } from 'node:path';

const require = createRequire(import.meta.url);

export type CvUpload = {
  fileName: string;
  buffer: Buffer;
};

/** Collapse excessive whitespace while keeping paragraph breaks. */
function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function fromPdf(buffer: Buffer): Promise<string> {
  const pdfParse = require('pdf-parse') as (b: Uint8Array) => Promise<{ text: string }>;
  // pdf.js reads bytes.buffer from offset 0 — pooled Buffers (byteOffset > 0) misparse,
  // so hand it a zero-offset copy.
  const data = new Uint8Array(buffer.byteLength);
  data.set(buffer);
  const parsed = await pdfParse(data);
  return parsed.text ?? '';
}

async function fromDocx(buffer: Buffer): Promise<string> {
  const mammoth = require('mammoth') as {
    extractRawText(input: { buffer: Buffer }): Promise<{ value: string }>;
  };
  const result = await mammoth.extractRawText({ buffer });
  return result.value ?? '';
}

/** Extension → extractor. Exposed for testing the dispatch table. */
export function extractorFor(fileName: string): 'pdf' | 'docx' | 'text' | null {
  const ext = extname(fileName).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (ext === '.docx') return 'docx';
  if (ext === '.txt' || ext === '.md' || ext === '.markdown') return 'text';
  return null;
}

/** Extract CV text from an upload. Throws on unsupported types / empty output. */
export async function extractCvText(upload: CvUpload): Promise<string> {
  const kind = extractorFor(upload.fileName);
  if (kind === null) {
    throw new Error(
      `Unsupported CV file type "${extname(upload.fileName) || upload.fileName}". Use PDF, DOCX, TXT or MD.`,
    );
  }

  let raw: string;
  if (kind === 'pdf') raw = await fromPdf(upload.buffer);
  else if (kind === 'docx') raw = await fromDocx(upload.buffer);
  else raw = upload.buffer.toString('utf8');

  const text = tidy(raw);
  if (text === '') {
    throw new Error('Could not extract any text from the uploaded CV.');
  }
  return text;
}

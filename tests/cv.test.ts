import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractCvText, extractorFor } from '../src/profile/cvText.js';
import { DEFAULT_PREFERENCES, ProfileService } from '../src/profile/profileService.js';

/** Build a tiny valid single-page PDF containing the given text. */
function tinyPdf(text: string): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null, // content stream placeholder
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  objects[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

describe('extractorFor (dispatch)', () => {
  it('routes by extension, case-insensitively', () => {
    expect(extractorFor('cv.pdf')).toBe('pdf');
    expect(extractorFor('CV.PDF')).toBe('pdf');
    expect(extractorFor('cv.docx')).toBe('docx');
    expect(extractorFor('cv.txt')).toBe('text');
    expect(extractorFor('cv.md')).toBe('text');
    expect(extractorFor('cv.exe')).toBeNull();
  });
});

describe('extractCvText', () => {
  it('extracts text from a PDF', async () => {
    const text = await extractCvText({
      fileName: 'cv.pdf',
      buffer: tinyPdf('Ahmed - Senior Angular Engineer'),
    });
    expect(text).toContain('Senior Angular Engineer');
  });

  it('decodes plain text/markdown and tidies whitespace', async () => {
    const text = await extractCvText({
      fileName: 'cv.md',
      buffer: Buffer.from('# Ahmed\r\n\r\n\r\nAngular   \nTypeScript\n', 'utf8'),
    });
    expect(text).toBe('# Ahmed\n\nAngular\nTypeScript');
  });

  it('rejects unsupported extensions and empty results', async () => {
    await expect(extractCvText({ fileName: 'cv.exe', buffer: Buffer.from('x') })).rejects.toThrow(
      /Unsupported/,
    );
    await expect(extractCvText({ fileName: 'cv.txt', buffer: Buffer.from('   ') })).rejects.toThrow(
      /extract any text/,
    );
  });
});

describe('ProfileService (data/ persistence)', () => {
  it('round-trips CV text + preferences and never exposes text in getCvInfo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jh-profile-'));
    try {
      const svc = new ProfileService(dir);
      expect(svc.getCvInfo()).toBeNull();
      expect(svc.getPreferences()).toEqual(DEFAULT_PREFERENCES);

      const info = svc.saveCv({ fileName: 'cv.pdf', text: 'Angular engineer CV text' });
      expect(info.chars).toBe('Angular engineer CV text'.length);
      expect(svc.getCvText()).toBe('Angular engineer CV text');
      expect(Object.keys(svc.getCvInfo()!)).toEqual(['fileName', 'chars', 'updatedAt']);

      const saved = svc.savePreferences({
        targetRoles: ['Angular Developer'],
        seniority: ['senior'],
        workModes: ['remote', 'hybrid'],
        locations: { tier1: ['Egypt'], tier2: ['UAE'], tier3: ['Remote'] },
      });
      expect(saved.workModes).toEqual(['remote', 'hybrid']);
      expect(svc.getPreferences().locations.tier2).toEqual(['UAE']);

      expect(svc.clearCv()).toBe(true);
      expect(svc.getCvInfo()).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects invalid preference shapes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jh-profile-'));
    try {
      const svc = new ProfileService(dir);
      expect(() => svc.savePreferences({ workModes: ['teleport'] })).toThrow(/Invalid preferences/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

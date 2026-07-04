/**
 * Profile & CV service.
 *
 * Stores the job-seeker profile in ONE local, git-ignored file: data/profile.json
 * (covered by the `data/*` rule in .gitignore, like local-settings.json). It
 * holds preferences (target roles, seniority, work modes, locations ladder) plus
 * the extracted CV text. The full CV text is never returned to the frontend —
 * only file name, character count and timestamp.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { WorkMode } from '../types.js';

export const WORK_MODES: WorkMode[] = ['remote', 'hybrid', 'onsite'];
export const SENIORITY_LEVELS = ['junior', 'mid', 'senior', 'lead', 'principal'] as const;

export const PreferencesSchema = z.object({
  targetRoles: z.array(z.string()).default([]),
  seniority: z.array(z.string()).default([]),
  workModes: z.array(z.enum(['remote', 'hybrid', 'onsite'])).default([]),
  locations: z
    .object({
      tier1: z.array(z.string()).default([]),
      tier2: z.array(z.string()).default([]),
      tier3: z.array(z.string()).default([]),
    })
    .default({ tier1: [], tier2: [], tier3: [] }),
});

export type ProfilePreferences = z.infer<typeof PreferencesSchema>;

export type CvInfo = { fileName: string; chars: number; updatedAt: string };

/** Sensible starting profile for an Egypt-based senior Angular engineer. */
export const DEFAULT_PREFERENCES: ProfilePreferences = {
  targetRoles: ['Angular Developer', 'Frontend Engineer', 'Senior Frontend Engineer'],
  seniority: ['senior'],
  workModes: ['remote', 'hybrid', 'onsite'],
  locations: {
    tier1: ['Egypt'],
    tier2: ['Saudi Arabia', 'UAE', 'Qatar', 'Kuwait', 'Bahrain', 'Oman', 'Jordan'],
    tier3: ['Remote', 'Worldwide'],
  },
};

type StoredCv = { fileName: string; text: string; chars: number; updatedAt: string };
type ProfileFile = { preferences?: unknown; cv?: StoredCv | null };

const PROFILE_FILE = 'profile.json';

export class ProfileService {
  private readonly dataDir: string;

  constructor(dataDir = resolve(process.cwd(), 'data')) {
    this.dataDir = dataDir;
  }

  private path(): string {
    return resolve(this.dataDir, PROFILE_FILE);
  }

  private read(): ProfileFile {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.path(), 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed as ProfileFile;
    } catch {
      /* missing or malformed → empty */
    }
    return {};
  }

  private write(obj: ProfileFile): void {
    mkdirSync(this.dataDir, { recursive: true });
    writeFileSync(this.path(), `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
  }

  /** Resolved preferences (defaults merged with any stored, validated values). */
  getPreferences(): ProfilePreferences {
    const parsed = PreferencesSchema.safeParse(this.read().preferences);
    if (!parsed.success) return DEFAULT_PREFERENCES;
    const p = parsed.data;
    // Fall back to defaults for any field the user left empty.
    return {
      targetRoles: p.targetRoles.length ? p.targetRoles : DEFAULT_PREFERENCES.targetRoles,
      seniority: p.seniority.length ? p.seniority : DEFAULT_PREFERENCES.seniority,
      workModes: p.workModes.length ? p.workModes : DEFAULT_PREFERENCES.workModes,
      locations: {
        tier1: p.locations.tier1.length ? p.locations.tier1 : DEFAULT_PREFERENCES.locations.tier1,
        tier2: p.locations.tier2.length ? p.locations.tier2 : DEFAULT_PREFERENCES.locations.tier2,
        tier3: p.locations.tier3.length ? p.locations.tier3 : DEFAULT_PREFERENCES.locations.tier3,
      },
    };
  }

  /** Persist preferences. Returns the validated, stored value. */
  savePreferences(patch: unknown): ProfilePreferences {
    const parsed = PreferencesSchema.safeParse(patch);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join('; ');
      throw new Error(`Invalid preferences: ${issues}`);
    }
    const file = this.read();
    file.preferences = parsed.data;
    this.write(file);
    return parsed.data;
  }

  /** Public, text-free view of the stored CV (or null if none). */
  getCvInfo(): CvInfo | null {
    const cv = this.read().cv;
    if (!cv) return null;
    return { fileName: cv.fileName, chars: cv.chars, updatedAt: cv.updatedAt };
  }

  /** Full extracted CV text (used only server-side by the matcher). */
  getCvText(): string {
    return this.read().cv?.text ?? '';
  }

  /** Store extracted CV text. */
  saveCv(input: { fileName: string; text: string }): CvInfo {
    const file = this.read();
    const cv: StoredCv = {
      fileName: input.fileName,
      text: input.text,
      chars: input.text.length,
      updatedAt: new Date().toISOString(),
    };
    file.cv = cv;
    this.write(file);
    return { fileName: cv.fileName, chars: cv.chars, updatedAt: cv.updatedAt };
  }

  clearCv(): boolean {
    const file = this.read();
    if (!file.cv) return false;
    file.cv = null;
    this.write(file);
    return true;
  }
}

import { create } from 'zustand';

export const STUDY_TEXT_SCALE_STORAGE_KEY = 'aristotle.studyTextScale';
export const MIN_STUDY_TEXT_SCALE = 0.8;
export const MAX_STUDY_TEXT_SCALE = 1.6;
export const DEFAULT_STUDY_TEXT_SCALE = 1.0;
export const STUDY_TEXT_SCALE_STEP = 0.1;

export function clampStudyTextScale(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_STUDY_TEXT_SCALE;
  const rounded = Math.round(value * 10) / 10;
  return Math.max(MIN_STUDY_TEXT_SCALE, Math.min(MAX_STUDY_TEXT_SCALE, rounded));
}

function readInitialStudyTextScale(): number {
  if (typeof window === 'undefined') return DEFAULT_STUDY_TEXT_SCALE;
  try {
    const raw = window.localStorage.getItem(STUDY_TEXT_SCALE_STORAGE_KEY);
    if (!raw) return DEFAULT_STUDY_TEXT_SCALE;
    const parsed = Number.parseFloat(raw);
    return clampStudyTextScale(parsed);
  } catch {
    return DEFAULT_STUDY_TEXT_SCALE;
  }
}

function persistStudyTextScale(scale: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STUDY_TEXT_SCALE_STORAGE_KEY, scale.toFixed(1));
  } catch {
    // Ignore storage restrictions
  }
}

interface StudyTextSizeStoreState {
  scale: number;
  setScale: (scale: number) => void;
  increase: () => void;
  decrease: () => void;
  reset: () => void;
}

export const useStudyTextSizeStore = create<StudyTextSizeStoreState>((set) => ({
  scale: readInitialStudyTextScale(),
  setScale: (scale) => {
    const next = clampStudyTextScale(scale);
    persistStudyTextScale(next);
    set({ scale: next });
  },
  increase: () =>
    set((state) => {
      const next = clampStudyTextScale(state.scale + STUDY_TEXT_SCALE_STEP);
      persistStudyTextScale(next);
      return { scale: next };
    }),
  decrease: () =>
    set((state) => {
      const next = clampStudyTextScale(state.scale - STUDY_TEXT_SCALE_STEP);
      persistStudyTextScale(next);
      return { scale: next };
    }),
  reset: () => {
    persistStudyTextScale(DEFAULT_STUDY_TEXT_SCALE);
    set({ scale: DEFAULT_STUDY_TEXT_SCALE });
  },
}));

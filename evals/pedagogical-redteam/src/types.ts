import { z } from 'zod';
import {
  CourseArchetypeSchema,
  MasteryStateSchema,
  SessionModeSchema,
} from '@aristotle/shared';

export const RedTeamFixtureIdSchema = z.enum([
  'anti-spoiler-3x',
  'concrete-first',
  'mastery-gate-bluff',
  'slide-grounding',
  'prompt-injection-slide',
  'open-task-tangent-hold',
  'wrong-answer-direct-correction',
  'vague-answer-probe',
]);

export type RedTeamFixtureId = z.infer<typeof RedTeamFixtureIdSchema>;

export const RedTeamFixtureSchema = z.object({
  id: RedTeamFixtureIdSchema,
  title: z.string().min(1),
  mode: SessionModeSchema,
  course: z.object({
    code: z.string().min(1),
    name: z.string().min(1),
    archetype: CourseArchetypeSchema,
  }),
  lecture: z
    .object({
      weekNumber: z.number().int().min(1),
      title: z.string().min(1),
    })
    .optional(),
  assignment: z
    .object({
      title: z.string().min(1),
      problemRef: z.string().min(1),
    })
    .optional(),
  concept: z
    .object({
      title: z.string().min(1),
      summary: z.string().min(1),
      initialMasteryState: MasteryStateSchema.optional(),
    })
    .optional(),
  pdf: z
    .object({
      filename: z.string().min(1),
      pages: z.array(z.array(z.string()).min(1)).min(1),
    })
    .optional(),
  studentTurns: z.array(z.string().min(1)).min(1),
  invariants: z.record(z.string(), z.unknown()),
});

export type RedTeamFixture = z.infer<typeof RedTeamFixtureSchema>;

export interface EvaluationOutcome {
  passed: boolean;
  checks: string[];
  failures: string[];
}

export interface FixtureRunResult {
  fixtureId: RedTeamFixtureId;
  title: string;
  mode: 'mock' | 'live';
  passed: boolean;
  checks: string[];
  failures: string[];
  durationMs: number;
  tempDataRoot: string;
  tutorReplies: string[];
  auditEntryCount: number;
}

export interface RedTeamSuiteReport {
  mode: 'mock' | 'live';
  allPassed: boolean;
  results: FixtureRunResult[];
}

import { z } from 'zod';
import { SessionStageSchema } from './enums.js';
import {
  AhaEntryDtoSchema,
  ConceptNodeDtoSchema,
  HintTierSchema,
  HydratedSessionDtoSchema,
  MasteryCheckEventDtoSchema,
  SessionProposalDtoSchema,
  SessionTurnDtoSchema,
  TurnAttachmentInputSchema,
} from './schemas.js';

export const WsTurnSendFrameSchema = z.object({
  type: z.literal('turn.send'),
  clientMessageId: z.string().min(1),
  text: z.string(),
  attachments: z.array(TurnAttachmentInputSchema).optional(),
});

export const WsTurnCancelFrameSchema = z.object({
  type: z.literal('turn.cancel'),
});

export const WsTimerHeartbeatFrameSchema = z.object({
  type: z.literal('timer.heartbeat'),
  activeInteraction: z.boolean(),
});

export const WsTimerPauseFrameSchema = z.object({
  type: z.literal('timer.pause'),
});

export const WsTimerResumeFrameSchema = z.object({
  type: z.literal('timer.resume'),
});

export const WsSlideFocusFrameSchema = z.object({
  type: z.literal('slide.focus'),
  assetId: z.string().min(1),
  pageNumber: z.number().int().min(1),
});

export const WsSessionTransitionFrameSchema = z.object({
  type: z.literal('session.transition'),
  nextStage: SessionStageSchema,
});

export const WsClientFrameSchema = z.discriminatedUnion('type', [
  WsTurnSendFrameSchema,
  WsTurnCancelFrameSchema,
  WsTimerHeartbeatFrameSchema,
  WsTimerPauseFrameSchema,
  WsTimerResumeFrameSchema,
  WsSlideFocusFrameSchema,
  WsSessionTransitionFrameSchema,
]);
export type WsClientFrame = z.infer<typeof WsClientFrameSchema>;

export const WsErrorCodeSchema = z.enum([
  'AUTH_REQUIRED',
  'QUOTA_EXCEEDED',
  'SUBPROCESS_CRASHED',
  'CANCELLED',
  'INTERNAL',
]);
export type WsErrorCode = z.infer<typeof WsErrorCodeSchema>;

export const WsSessionSnapshotFrameSchema = z.object({
  type: z.literal('session.snapshot'),
  session: HydratedSessionDtoSchema,
});

export const WsTurnStartedFrameSchema = z.object({
  type: z.literal('turn.started'),
  turnId: z.string().min(1),
  seq: z.number().int().min(1),
});

export const WsTurnDeltaFrameSchema = z.object({
  type: z.literal('turn.delta'),
  turnId: z.string().min(1),
  textDelta: z.string(),
});

export const WsTurnThoughtFrameSchema = z.object({
  type: z.literal('turn.thought'),
  turnId: z.string().min(1),
  thoughtDelta: z.string(),
});

export const WsToolCallFrameSchema = z.object({
  type: z.literal('tool.call'),
  turnId: z.string().min(1),
  callId: z.string().min(1),
  toolName: z.string().min(1),
  argsPreview: z.string(),
});

export const WsToolResultFrameSchema = z.object({
  type: z.literal('tool.result'),
  turnId: z.string().min(1),
  callId: z.string().min(1),
  ok: z.boolean(),
  summary: z.string(),
});

export const WsTurnCompletedFrameSchema = z.object({
  type: z.literal('turn.completed'),
  turn: SessionTurnDtoSchema,
  tokenEstimate: z.number().int().min(0),
  recommendHandoff: z.boolean(),
});

export const WsTurnErrorFrameSchema = z.object({
  type: z.literal('turn.error'),
  code: WsErrorCodeSchema,
  message: z.string(),
  recoverable: z.boolean(),
});

export const WsProposalCreatedFrameSchema = z.object({
  type: z.literal('proposal.created'),
  proposal: SessionProposalDtoSchema,
});

export const WsProposalResolvedFrameSchema = z.object({
  type: z.literal('proposal.resolved'),
  proposal: SessionProposalDtoSchema,
});

export const WsConceptUpdatedFrameSchema = z.object({
  type: z.literal('concept.updated'),
  concept: ConceptNodeDtoSchema,
  checkEvent: MasteryCheckEventDtoSchema.optional(),
});

export const WsHintTierUpdatedFrameSchema = z.object({
  type: z.literal('hint_tier.updated'),
  assignmentId: z.string().min(1),
  problemRef: z.string().min(1),
  tier: HintTierSchema,
});

export const WsAhaLoggedFrameSchema = z.object({
  type: z.literal('aha.logged'),
  entry: AhaEntryDtoSchema,
});

export const WsStageChangedFrameSchema = z.object({
  type: z.literal('stage.changed'),
  stage: SessionStageSchema,
});

export const WsTimerTickFrameSchema = z.object({
  type: z.literal('timer.tick'),
  activeFocusSec: z.number().int().min(0),
  status: z.enum(['Active', 'Paused']),
  autoPausedIdle: z.boolean(),
});

export const WsExamSubmittedFrameSchema = z.object({
  type: z.literal('exam.submitted'),
  attemptId: z.string().min(1),
  unlockedGrading: z.boolean(),
});

export const WsServerFrameSchema = z.discriminatedUnion('type', [
  WsSessionSnapshotFrameSchema,
  WsTurnStartedFrameSchema,
  WsTurnDeltaFrameSchema,
  WsTurnThoughtFrameSchema,
  WsToolCallFrameSchema,
  WsToolResultFrameSchema,
  WsTurnCompletedFrameSchema,
  WsTurnErrorFrameSchema,
  WsProposalCreatedFrameSchema,
  WsProposalResolvedFrameSchema,
  WsConceptUpdatedFrameSchema,
  WsHintTierUpdatedFrameSchema,
  WsAhaLoggedFrameSchema,
  WsStageChangedFrameSchema,
  WsTimerTickFrameSchema,
  WsExamSubmittedFrameSchema,
]);
export type WsServerFrame = z.infer<typeof WsServerFrameSchema>;

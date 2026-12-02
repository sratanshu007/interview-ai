import type { AnswerFormat, Category, CodingLanguage, Lang } from './types';

// ---------------------------------------------------------------------------
// WebSocket protocol (renderer <-> embedded backend)
// ---------------------------------------------------------------------------

export type AskKind = 'interview' | 'coding';

export interface AskMessage {
  type: 'ask';
  /** Client-generated id; every server event for this request echoes it. */
  id: string;
  kind: AskKind;
  question: string;
  sessionId: number | null;
  /** Overrides the default format from settings. */
  format?: AnswerFormat;
  /** Coding only. */
  codingLanguage?: CodingLanguage;
  /** Skip the answer cache (used by "regenerate"). */
  force?: boolean;
  /** Override auto-detected category. */
  category?: Category;
}

export interface CancelMessage {
  type: 'cancel';
  id: string;
}

export type ClientMessage = AskMessage | CancelMessage;

export interface AnswerStartEvent {
  type: 'answer.start';
  id: string;
  question: string;
  category: Category;
  language: Lang;
  format: AnswerFormat;
  model: string;
  provider: string;
  sessionId: number;
}
export interface AnswerDeltaEvent {
  type: 'answer.delta';
  id: string;
  text: string;
}
export interface AnswerDoneEvent {
  type: 'answer.done';
  id: string;
  turnId: number | null;
  latencyMs: number;
  firstTokenMs: number | null;
  cached: boolean;
}
export interface AnswerErrorEvent {
  type: 'answer.error';
  id: string;
  message: string;
}
export interface AnswerCancelledEvent {
  type: 'answer.cancelled';
  id: string;
}
export interface HelloEvent {
  type: 'hello';
  version: string;
}

export type ServerEvent =
  | HelloEvent
  | AnswerStartEvent
  | AnswerDeltaEvent
  | AnswerDoneEvent
  | AnswerErrorEvent
  | AnswerCancelledEvent;

import type { Character, Scene, VideoFormat } from '../../types/studio';

export interface ProviderProgressEvent {
  progress: number; // 0..100
  stageLabel: string;
}

export interface TtsSynthesisRequest {
  scene: Scene;
  character?: Character;
  voiceId: string;
  text: string;
  signal: AbortSignal;
  simulateFailure?: boolean;
  onProgress: (event: ProviderProgressEvent) => void;
}

export interface TtsSynthesisResult {
  audioUrl: string;
  durationSec: number;
  providerName: string;
  voiceIdUsed: string;
}

export interface VideoGenerationRequest {
  scene: Scene;
  characters: Character[];
  format: VideoFormat;
  prompt: string;
  negativePrompt: string;
  durationSec: number;
  signal: AbortSignal;
  simulateFailure?: boolean;
  onProgress: (event: ProviderProgressEvent) => void;
}

export interface VideoGenerationResult {
  videoThumbnailUrl: string;
  videoClipUrl?: string;
  durationSec: number;
  providerName: string;
}

export interface LipSyncRequest {
  scene: Scene;
  audioUrl: string;
  videoThumbnailUrl: string;
  signal: AbortSignal;
  simulateFailure?: boolean;
  onProgress: (event: ProviderProgressEvent) => void;
}

export interface LipSyncResult {
  syncedThumbnailUrl: string;
  providerName: string;
}

export interface TtsProvider {
  readonly id: string;
  readonly name: string;
  synthesize(req: TtsSynthesisRequest): Promise<TtsSynthesisResult>;
}

export interface VideoProvider {
  readonly id: string;
  readonly name: string;
  generate(req: VideoGenerationRequest): Promise<VideoGenerationResult>;
}

export interface LipSyncProvider {
  readonly id: string;
  readonly name: string;
  sync(req: LipSyncRequest): Promise<LipSyncResult>;
}

import type { CharacterDerivedView, LayeredPoseView } from './character-view';

export interface ImageGenerationRequest {
  prompt: string;
  layered2d?: boolean;
  layeredPose?: LayeredPoseView;
  negativePrompt?: string;
  width?: number;
  height?: number;
  characterReferencePaths?: string[];
  referenceFilename?:string;
  wardrobeReferencePath?:string;
  wardrobeFilename?:string;
  freshReference?:boolean;
  referenceSubject?:'character'|'environment';
  characterView?: CharacterDerivedView;
  poseFilename?: string;
  requireReference?: boolean;
  seed?: number;
}

export interface ImageGenerationResult {
  providerName: string;
  providerModel?: string;
  relativePath: string;
  mimeType: string;
  metadata: Record<string, unknown>;
}

export interface VoiceGenerationRequest {
  text: string;
  language: string;
  voiceModelPath?: string;
  speaker?: string;
  emotion?:string;
  pace?:string;
}

export interface VoiceGenerationResult {
  providerName: string;
  providerModel?: string;
  relativePath: string;
  mimeType: string;
  metadata: Record<string, unknown>;
}

export interface ImageGenerationProvider {
  readonly name: string;
  healthCheck(): Promise<{ status: 'healthy' | 'unhealthy'; detail?: string }>;
  generate(request: ImageGenerationRequest): Promise<ImageGenerationResult>;
}

export interface VoiceGenerationProvider {
  readonly name: string;
  healthCheck(): Promise<{ status: 'healthy' | 'unhealthy'; detail?: string }>;
  generate(request: VoiceGenerationRequest): Promise<VoiceGenerationResult>;
}

export interface NeuralVoiceGenerationProvider extends VoiceGenerationProvider {
  supportsLanguage(language: string): Promise<boolean>;
}

export interface TextGenerationRequest {
  model: string;
  prompt: string;
  temperature?: number;
  timeoutMs?: number;
  numPredict?: number;
  repeatPenalty?: number;
  repeatLastN?: number;
  numCtx?: number;
  images?: string[]; // base64 local media samples for vision-capable Ollama models
  formatSchema?: Record<string, unknown>;
}

export interface TextGenerationResult {
  text: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  durationMs: number;
  doneReason?: string; // e.g. Ollama stop or length (token budget exhausted)
}

export interface TextGenerationProvider {
  readonly name: string;
  readonly supportedCapabilities: readonly string[];
  healthCheck(): Promise<{ status: 'healthy' | 'unhealthy'; detail?: string }>;
  listModels(): Promise<string[]>;
  generate(request: TextGenerationRequest): Promise<TextGenerationResult>;
}

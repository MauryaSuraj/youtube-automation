import { BadRequestException } from '@nestjs/common';

export function normalizeVoiceLanguage(language: string): 'hi-IN' | 'en-US' {
  const normalized = language.trim().toLowerCase().replace(/_/g, '-');
  if (['hi', 'hi-in', 'hindi'].includes(normalized)) return 'hi-IN';
  if (['en', 'en-us', 'en-in', 'english'].includes(normalized)) return 'en-US';
  throw new BadRequestException(`Unsupported voice language: ${language}`);
}
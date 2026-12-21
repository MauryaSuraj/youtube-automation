import { z } from 'zod';

const normalizeNarration = (text: string) => text.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase();

export const GeneratedScriptSchema = z.object({
  title: z.string().min(3).max(200),
  language: z.string().min(2).max(35),
  summary: z.string().min(20).max(1000),
  scenes: z.array(
    z.object({
      sceneNumber: z.number().int().positive(),
      sceneTitle: z.string().min(2).max(200),
      durationSeconds: z.number().int().min(5).max(900),
      narration: z.string().min(10).max(5000),
      visualDescription: z.string().min(10).max(3000),
    }),
  ).min(1).max(30),
  closingCallToAction: z.string().min(10).max(1000).optional(),
}).superRefine((script, context) => {
  const seen = new Map<string, number>();
  script.scenes.forEach((scene, index) => {
    if (scene.sceneNumber !== index + 1) {
      context.addIssue({ code: 'custom', path: ['scenes', index, 'sceneNumber'], message: 'Scene numbers must start at 1 and be sequential' });
    }
    const narration = normalizeNarration(scene.narration);
    if (seen.has(narration)) {
      context.addIssue({ code: 'custom', path: ['scenes', index, 'narration'], message: `Narration duplicates scene ${seen.get(narration)}` });
    } else {
      seen.set(narration, scene.sceneNumber);
    }
  });
});

export type GeneratedScript = z.infer<typeof GeneratedScriptSchema>;

export function scriptQualityWarnings(script: GeneratedScript): string[] {
  const warnings: string[] = [];
  const grams = script.scenes.map((scene) => {
    const text = normalizeNarration(scene.narration);
    const result = new Set<string>();
    for (let index = 0; index + 3 <= text.length; index += 1) result.add(text.slice(index, index + 3));
    return result;
  });
  for (let i = 0; i < grams.length; i += 1) {
    for (let j = i + 1; j < grams.length; j += 1) {
      const overlap = [...grams[i]].filter((gram) => grams[j].has(gram)).length;
      if (grams[i].size && grams[j].size && (2 * overlap) / (grams[i].size + grams[j].size) >= 0.8) {
        warnings.push(`Scenes ${i + 1} and ${j + 1} have similar narration; review before approval.`);
      }
    }
  }
  return warnings;
}

export function validateScriptLanguage(script: GeneratedScript, channelLanguage: string): void {
  const normalize = (language: string) => {
    const lower = language.trim().toLowerCase();
    if (lower === 'hindi' || lower === 'hi-in') return 'hi';
    if (lower === 'english' || lower === 'en-us' || lower === 'en-in') return 'en';
    return lower;
  };
  const expected = normalize(channelLanguage);
  if (normalize(script.language) !== expected) {
    throw new Error(`Script language must match channel language (${channelLanguage})`);
  }
  if (expected === 'hi') {
    for (const scene of script.scenes) {
      const letters = scene.narration.match(/\p{L}/gu) ?? [];
      const hindiLetters = letters.filter(letter => /\p{Script=Devanagari}/u.test(letter));
      if (!letters.length || hindiLetters.length / letters.length < 0.75) {
        throw new Error('Hindi narration must be written primarily in Devanagari in scene '+scene.sceneNumber);
      }
    }
  }
}

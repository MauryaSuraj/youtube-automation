import { z } from 'zod';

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
});

export type GeneratedScript = z.infer<typeof GeneratedScriptSchema>;

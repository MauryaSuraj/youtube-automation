import { z } from 'zod';
export const SeoSchema = z.object({
  title: z.string().trim().min(3).max(100).refine(v => !/[<>]/.test(v), 'Title cannot contain angle brackets'),
  description: z.string().trim().min(10).max(4500).refine(v => Buffer.byteLength(v, 'utf8') <= 5000 && !/[<>]/.test(v), 'Description exceeds YouTube limits or contains angle brackets'),
  tags: z.array(z.string().trim().min(1).max(100)).max(20).refine(v => v.join(',').length <= 450 && Buffer.byteLength(v.join(','), 'utf8') <= 500, 'Tags exceed safe length'),
  categoryId: z.string().regex(/^\d{1,3}$/),
}).strict();
export type SeoData = z.infer<typeof SeoSchema>;
export const PublishRequestSchema = z.object({
  madeForKids: z.boolean(),
  syntheticContent: z.boolean(),
  mode: z.enum(['PRIVATE', 'SCHEDULED']),
  publishAt: z.iso.datetime({ offset: true }).optional(),
}).strict().superRefine((v, ctx) => {
  if (v.mode === 'SCHEDULED' && (!v.publishAt || Date.parse(v.publishAt) < Date.now() + 10 * 60_000))
    ctx.addIssue({ code: 'custom', message: 'Choose a scheduled time at least 10 minutes in the future', path: ['publishAt'] });
  if (v.mode === 'PRIVATE' && v.publishAt) ctx.addIssue({ code: 'custom', message: 'Private uploads must not specify publishAt' });
});
export type PublishRequest = z.infer<typeof PublishRequestSchema>;
export function fallbackSeo(title: string, summary: string, keywords: string[], visual: boolean): SeoData {
  const clean = (x: string) => x.replace(/[<>]/g, '').trim();
  const t = [...clean(title)].slice(0, 95).join('') || 'Original story';
  // Bound by UTF-8 bytes as well as character count.
  let desc = clean(summary) || 'An original animated story.';
  if (visual) desc += '\n\n#Shorts';
  while (Buffer.byteLength(desc, 'utf8') > 4500 || desc.length > 4500) desc = desc.slice(0, -1);
  if (desc.length < 10) desc += '\nOriginal animated story.';
  const tags: string[] = [];
  for (const k of [...new Set(keywords.map(clean))]) if (k && k.length <= 100 && tags.length < 15 &&
    Buffer.byteLength([...tags,k].join(','), 'utf8') < 450) tags.push(k);
  return SeoSchema.parse({ title: t.length >= 3 ? t : 'Original story', description: desc, tags, categoryId: '24' });
}

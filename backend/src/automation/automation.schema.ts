import { z } from 'zod';
export const AutomationConfigSchema = z.object({
  productionMode: z.enum(['VISUAL_STORY','NARRATED_STORY']),
  workflowMode: z.enum(['HYBRID','AUTOMATIC']),
  researchPrompt: z.string().trim().min(3).max(1500),
  useYoutubeEvidence: z.boolean(),
  autoUpload: z.boolean(),
  requirePackagingReview: z.boolean().optional(),
  autoAudienceSync: z.boolean().optional(),
  publishMode: z.enum(['PRIVATE','SCHEDULED']),
  madeForKids: z.boolean().nullable(),
  syntheticContent: z.boolean(),
}).strict().refine(c => !c.autoUpload || (c.workflowMode === 'AUTOMATIC' && c.madeForKids !== null),
  'Automatic upload requires Automatic production and an explicitly selected audience');
export const AutomationPolicySchema = z.object({
  enabled: z.boolean(), nextPublishAt: z.iso.datetime({offset:true}),
  intervalHours: z.number().int().min(6).max(24*30),
  leadHours: z.number().int().min(1).max(24*7),
  config: AutomationConfigSchema,
}).strict().refine(p=>p.leadHours<=p.intervalHours,'Lead time cannot exceed schedule interval');
export type AutomationConfig = z.infer<typeof AutomationConfigSchema>;
export function nextFutureSlot(planned: Date, intervalHours: number, now: Date, minimumLeadMs = 10*60_000): Date {
  const interval = intervalHours*3600_000;
  if (!Number.isFinite(interval) || interval <= 0) throw new Error('Invalid interval');
  const threshold = now.getTime()+minimumLeadMs;
  const first = planned.getTime();
  const steps = Math.max(0,Math.ceil((threshold-first)/interval));
  return new Date(first+steps*interval);
}

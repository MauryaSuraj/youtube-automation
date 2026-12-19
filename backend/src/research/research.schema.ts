import { z } from 'zod';

export const ResearchIdeaSchema = z.object({
  ideas: z.array(z.object({
    title: z.string().min(3).max(200),
    description: z.string().min(20).max(1000),
    rationale: z.string().min(20).max(1000),
    productionComplexity: z.number().int().min(1).max(5),
    relevance: z.number().min(0).max(100),
    demand: z.number().min(0).max(100),
    feasibility: z.number().min(0).max(100),
    freshness: z.number().min(0).max(100),
    keywords: z.array(z.string().min(2).max(100)).min(1).max(12),
  })).min(1).max(12),
});

export type ResearchIdeaResult = z.infer<typeof ResearchIdeaSchema>;

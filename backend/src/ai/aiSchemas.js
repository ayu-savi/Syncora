import { z } from 'zod';

export const transcriptionSegmentResultSchema = z.object({
  speakerName: z.string().trim().min(1).max(120).optional().default('Speaker'),
  text: z.string().trim().min(1).max(5000),
  startMs: z.number().min(0).optional().default(0),
  endMs: z.number().min(0).optional(),
});

export const transcriptionResultSchema = z.object({
  text: z.string().trim().min(1),
  segments: z.array(transcriptionSegmentResultSchema).optional(),
});

export const analyzedActionItemSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(1500).optional().default(''),
  suggestedAssigneeName: z.string().trim().max(120).nullable().optional().default(null),
  suggestedDueDate: z.string().trim().max(40).nullable().optional().default(null),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional().default('medium'),
});

export const meetingAnalysisResultSchema = z.object({
  summary: z.string().trim().min(1).max(4000),
  keyPoints: z.array(z.string().trim().min(1).max(500)).max(20),
  decisions: z.array(z.string().trim().min(1).max(500)).max(20),
  actionItems: z.array(analyzedActionItemSchema).max(25),
});

export const workspaceInsightStepSchema = z.object({
  title: z.string().trim().min(1).max(200),
  rationale: z.string().trim().min(1).max(600),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional().default('medium'),
});

export const workspaceInsightsResultSchema = z.object({
  overview: z.string().trim().min(1).max(4000),
  highlights: z.array(z.string().trim().min(1).max(500)).max(15),
  risks: z.array(z.string().trim().min(1).max(500)).max(15),
  recommendedNextSteps: z.array(workspaceInsightStepSchema).max(15),
});

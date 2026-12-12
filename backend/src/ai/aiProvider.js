import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import {
  analyzedActionItemSchema,
  meetingAnalysisResultSchema,
  transcriptionResultSchema,
  transcriptionSegmentResultSchema,
} from './aiSchemas.js';
import { createMockAiProvider } from './mockAiProvider.js';
import { createOpenAiProvider } from './openaiAiProvider.js';

export {
  analyzedActionItemSchema,
  meetingAnalysisResultSchema,
  transcriptionResultSchema,
  transcriptionSegmentResultSchema,
};

export function createAiProvider(options = {}) {
  const providerName = (options.provider || env.AI_PROVIDER || 'mock').toLowerCase();

  if (providerName === 'mock') {
    return createMockAiProvider({
      model: options.model || 'mock-meeting-analyzer-v1',
      transcribeModel: options.transcribeModel || 'mock-transcribe-v1',
    });
  }

  if (providerName === 'openai') {
    return createOpenAiProvider({
      apiKey: options.apiKey !== undefined ? options.apiKey : env.AI_API_KEY,
      baseUrl: options.baseUrl || env.AI_BASE_URL,
      model: options.model || env.AI_MODEL,
      transcribeModel: options.transcribeModel || env.AI_TRANSCRIBE_MODEL,
      timeoutMs: options.timeoutMs || env.AI_TIMEOUT_MS,
      fetchImpl: options.fetchImpl,
    });
  }

  throw new ApiError(500, 'INVALID_AI_PROVIDER', `Unsupported AI provider "${providerName}"`);
}

export const defaultAiProvider = createAiProvider();

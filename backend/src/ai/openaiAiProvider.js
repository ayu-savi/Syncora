import { ApiError } from '../utils/ApiError.js';
import {
  meetingAnalysisResultSchema,
  transcriptionResultSchema,
  workspaceInsightsResultSchema,
} from './aiSchemas.js';

function formatTimestamp(ms) {
  const totalSeconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const secs = String(totalSeconds % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      ...options,
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new ApiError(504, 'AI_PROVIDER_TIMEOUT', 'AI provider request timed out');
    }
    throw new ApiError(502, 'AI_PROVIDER_ERROR', err?.message || 'AI provider request failed');
  } finally {
    clearTimeout(timer);
  }
}

export function createOpenAiProvider(config = {}) {
  const apiKey = (config.apiKey || '').trim();
  const baseUrl = (config.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = config.model || 'gpt-4o-mini';
  const transcribeModel = config.transcribeModel || 'whisper-1';
  const timeoutMs = config.timeoutMs || 20000;
  const fetchImpl = config.fetchImpl || globalThis.fetch;

  function ensureConfigured() {
    if (!apiKey) {
      throw new ApiError(
        503,
        'AI_PROVIDER_UNCONFIGURED',
        'AI_API_KEY must be configured when using the OpenAI provider',
      );
    }
  }

  return {
    name: 'openai',
    model,
    transcribeModel,

    async transcribeAudio({ buffer, mimeType = 'audio/webm', filename = 'audio.webm', language, speakerName = 'Speaker', timestampMs = 0 }) {
      ensureConfigured();

      const formData = new FormData();
      const blob = new Blob([buffer], { type: mimeType || 'audio/webm' });
      formData.append('file', blob, filename || 'audio.webm');
      formData.append('model', transcribeModel);
      formData.append('response_format', 'verbose_json');
      if (language) {
        formData.append('language', language);
      }

      const response = await fetchWithTimeout(
        fetchImpl,
        `${baseUrl}/audio/transcriptions`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
          },
          body: formData,
        },
        timeoutMs,
      );

      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new ApiError(502, 'AI_INVALID_RESPONSE', 'Transcription provider returned non-JSON response');
      }

      if (!response.ok) {
        throw new ApiError(
          502,
          'AI_PROVIDER_ERROR',
          payload?.error?.message || `Transcription failed with status ${response.status}`,
        );
      }

      const baseMs = Number.isFinite(Number(timestampMs)) && Number(timestampMs) >= 0 ? Number(timestampMs) : 0;
      const segments = Array.isArray(payload.segments) && payload.segments.length > 0
        ? payload.segments
            .filter((seg) => seg && typeof seg.text === 'string' && seg.text.trim())
            .map((seg) => ({
              speakerName: speakerName || 'Speaker',
              text: seg.text.trim(),
              startMs: baseMs + Math.round((Number(seg.start) || 0) * 1000),
              endMs: baseMs + Math.round((Number(seg.end) || 0) * 1000),
            }))
        : undefined;

      const parsed = transcriptionResultSchema.safeParse({
        text: typeof payload.text === 'string' ? payload.text : '',
        segments,
      });

      if (!parsed.success) {
        throw new ApiError(502, 'AI_INVALID_RESPONSE', 'Transcription provider returned an invalid payload');
      }

      return parsed.data;
    },

    async analyzeMeetingTranscript({ meetingTitle = 'Meeting', transcriptSegments = [], existingDecisions = [] }) {
      ensureConfigured();

      const formattedLines = transcriptSegments
        .map((seg) => `[${formatTimestamp(seg.timestampMs)}] ${seg.speakerName}: ${seg.text}`)
        .join('\n');

      const systemPrompt = [
        'You are an AI meeting analyst for Syncora.',
        'Analyze the meeting transcript and respond ONLY with a valid JSON object matching this shape:',
        '{"summary": string, "keyPoints": string[], "decisions": string[], "actionItems": [{"title": string, "description": string, "suggestedAssigneeName": string|null, "suggestedDueDate": string|null, "priority": "low"|"medium"|"high"|"urgent"}]}',
      ].join(' ');

      const userPrompt = [
        `Meeting Title: ${meetingTitle}`,
        existingDecisions.length > 0
          ? `Existing Decisions:\n${existingDecisions.map((d) => `- ${d}`).join('\n')}`
          : '',
        'Transcript:',
        formattedLines,
      ]
        .filter(Boolean)
        .join('\n\n');

      const response = await fetchWithTimeout(
        fetchImpl,
        `${baseUrl}/chat/completions`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            temperature: 0.2,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          }),
        },
        timeoutMs,
      );

      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new ApiError(502, 'AI_INVALID_RESPONSE', 'AI analysis provider returned non-JSON HTTP response');
      }

      if (!response.ok) {
        throw new ApiError(
          502,
          'AI_PROVIDER_ERROR',
          payload?.error?.message || `AI analysis failed with status ${response.status}`,
        );
      }

      const contentText = payload?.choices?.[0]?.message?.content;
      if (typeof contentText !== 'string' || !contentText.trim()) {
        throw new ApiError(502, 'AI_INVALID_RESPONSE', 'AI analysis response content is empty');
      }

      let structured;
      try {
        structured = JSON.parse(contentText);
      } catch {
        throw new ApiError(502, 'AI_INVALID_RESPONSE', 'AI analysis content is not valid JSON');
      }

      const validated = meetingAnalysisResultSchema.safeParse(structured);
      if (!validated.success) {
        throw new ApiError(502, 'AI_INVALID_RESPONSE', 'AI analysis JSON failed schema validation');
      }

      return validated.data;
    },

    async generateWorkspaceInsights({
      workspaceName = 'Workspace',
      recentMeetings = [],
      recentDecisions = [],
      taskStats = {},
      overdueOrBlockedTasks = [],
    }) {
      ensureConfigured();

      const systemPrompt = [
        'You are an AI project intelligence advisor for Syncora.',
        'Respond ONLY with a valid JSON object matching this shape:',
        '{"overview": string, "highlights": string[], "risks": string[], "recommendedNextSteps": [{"title": string, "rationale": string, "priority": "low"|"medium"|"high"|"urgent"}]}',
      ].join(' ');

      const userPrompt = JSON.stringify({
        workspaceName,
        taskStats,
        recentMeetings: recentMeetings.map((m) => ({ title: m.title, status: m.status, endedAt: m.endedAt })),
        recentDecisions,
        overdueOrBlockedTasks: overdueOrBlockedTasks.map((t) => ({
          title: t.title,
          status: t.status,
          priority: t.priority,
          dueDate: t.dueDate,
        })),
      });

      const response = await fetchWithTimeout(
        fetchImpl,
        `${baseUrl}/chat/completions`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            temperature: 0.2,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          }),
        },
        timeoutMs,
      );

      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new ApiError(502, 'AI_INVALID_RESPONSE', 'AI insights provider returned non-JSON HTTP response');
      }

      if (!response.ok) {
        throw new ApiError(
          502,
          'AI_PROVIDER_ERROR',
          payload?.error?.message || `AI insights generation failed with status ${response.status}`,
        );
      }

      const contentText = payload?.choices?.[0]?.message?.content;
      if (typeof contentText !== 'string' || !contentText.trim()) {
        throw new ApiError(502, 'AI_INVALID_RESPONSE', 'AI insights response content is empty');
      }

      let structured;
      try {
        structured = JSON.parse(contentText);
      } catch {
        throw new ApiError(502, 'AI_INVALID_RESPONSE', 'AI insights content is not valid JSON');
      }

      const validated = workspaceInsightsResultSchema.safeParse(structured);
      if (!validated.success) {
        throw new ApiError(502, 'AI_INVALID_RESPONSE', 'AI insights JSON failed schema validation');
      }

      return validated.data;
    },
  };
}

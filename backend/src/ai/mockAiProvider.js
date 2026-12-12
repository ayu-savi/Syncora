import { meetingAnalysisResultSchema, transcriptionResultSchema } from './aiSchemas.js';

const DECISION_PATTERN = /\b(decided|agreed|approved|confirmed|resolved|finalize[d]?|sign[- ]off|consensus|we will use)\b/i;
const ACTION_PATTERN = /\b(action|todo|follow[- ]?up|need to|should|will\s+\w+|assign(?:ed)?|prepare|update|review|fix|send|deploy|create|schedule|share|draft|investigate)\b/i;
const URGENT_PATTERN = /\b(urgent|asap|critical|immediately|blocker|p0)\b/i;
const HIGH_PATTERN = /\b(high priority|important|by tomorrow|end of day|eod|p1|deadline)\b/i;
const LOW_PATTERN = /\b(low priority|nice to have|whenever|later)\b/i;
const ISO_DATE_PATTERN = /\b(20\d{2}-\d{2}-\d{2})\b/;
const ASSIGN_TO_PATTERN = /(?:^|\s)(?:@|assign(?:ed)? to\s+|owner:\s*)([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/;

function inferPriority(text) {
  if (URGENT_PATTERN.test(text)) return 'urgent';
  if (HIGH_PATTERN.test(text)) return 'high';
  if (LOW_PATTERN.test(text)) return 'low';
  return 'medium';
}

function cleanActionTitle(rawText) {
  const withoutPrefix = rawText
    .replace(/^(?:action(?:\s+item)?\s*:?\s*|todo\s*:?\s*|follow[- ]?up\s*:?\s*)/i, '')
    .trim();
  const singleSentence = withoutPrefix.split(/[.!?](?:\s|$)/)[0].trim() || withoutPrefix;
  if (singleSentence.length <= 140) return singleSentence;
  return `${singleSentence.slice(0, 137).trim()}...`;
}

export function createMockAiProvider(config = {}) {
  const model = config.model || 'mock-meeting-analyzer-v1';
  const transcribeModel = config.transcribeModel || 'mock-transcribe-v1';

  return {
    name: 'mock',
    model,
    transcribeModel,

    async transcribeAudio({ buffer, filename = 'recording.webm', speakerName = 'Speaker', timestampMs = 0 }) {
      const sizeKb = buffer ? Math.max(1, Math.round(buffer.length / 1024)) : 1;
      const stem = filename.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'meeting audio';
      const baseMs = Number.isFinite(Number(timestampMs)) && Number(timestampMs) >= 0 ? Number(timestampMs) : 0;

      const segments = [
        {
          speakerName: speakerName || 'Speaker',
          text: `Audio notes captured from "${stem}" (${sizeKb} KB recording): reviewed sprint progress and next deliverables.`,
          startMs: baseMs,
          endMs: baseMs + 5000,
        },
        {
          speakerName: speakerName || 'Speaker',
          text: `Action item: follow up on milestones discussed in "${stem}".`,
          startMs: baseMs + 5000,
          endMs: baseMs + 9000,
        },
      ];

      return transcriptionResultSchema.parse({
        text: segments.map((s) => s.text).join(' '),
        segments,
      });
    },

    async analyzeMeetingTranscript({ meetingTitle = 'Meeting', transcriptSegments = [], existingDecisions = [] }) {
      const validSegments = (transcriptSegments || []).filter(
        (seg) => seg && typeof seg.text === 'string' && seg.text.trim().length > 0,
      );

      const speakers = [];
      for (const seg of validSegments) {
        const name = (seg.speakerName || 'Participant').trim();
        if (name && !speakers.includes(name)) {
          speakers.push(name);
        }
      }

      const keyPoints = [];
      const decisions = [...(existingDecisions || []).filter((d) => typeof d === 'string' && d.trim())];
      const actionItems = [];
      const seenActionTitles = new Set();

      for (const seg of validSegments) {
        const line = seg.text.trim();
        const speaker = (seg.speakerName || 'Participant').trim();

        if (keyPoints.length < 6) {
          const concise = line.length > 220 ? `${line.slice(0, 217).trim()}...` : line;
          const labeled = `${speaker}: ${concise}`;
          if (!keyPoints.includes(labeled)) {
            keyPoints.push(labeled);
          }
        }

        const isDecision = DECISION_PATTERN.test(line);
        if (isDecision && decisions.length < 8) {
          const formattedDecision = line.length > 260 ? `${line.slice(0, 257).trim()}...` : line;
          if (!decisions.includes(formattedDecision)) {
            decisions.push(formattedDecision);
          }
        }

        const isExplicitAction = /^(?:action|todo|follow[- ]?up)/i.test(line) || ASSIGN_TO_PATTERN.test(line) || ISO_DATE_PATTERN.test(line);
        if ((isExplicitAction || (!isDecision && ACTION_PATTERN.test(line))) && actionItems.length < 10) {
          const title = cleanActionTitle(line);
          const dedupeKey = title.toLowerCase();
          if (title && !seenActionTitles.has(dedupeKey)) {
            seenActionTitles.add(dedupeKey);
            const explicitAssignee = line.match(ASSIGN_TO_PATTERN)?.[1] || null;
            const dateMatch = line.match(ISO_DATE_PATTERN)?.[1] || null;

            actionItems.push({
              title,
              description: `Captured from ${speaker} during "${meetingTitle}": ${line}`,
              suggestedAssigneeName: explicitAssignee || speaker || null,
              suggestedDueDate: dateMatch,
              priority: inferPriority(line),
            });
          }
        }
      }

      if (decisions.length === 0) {
        decisions.push(`Proceed with alignment from "${meetingTitle}" based on the ${validSegments.length} recorded discussion segment(s).`);
      }

      if (actionItems.length === 0) {
        actionItems.push({
          title: `Review notes and confirm owners for "${meetingTitle}"`,
          description: 'Follow up with meeting participants to assign concrete deliverables.',
          suggestedAssigneeName: speakers[0] || null,
          suggestedDueDate: null,
          priority: 'medium',
        });
      }

      const participantSummary = speakers.length > 0
        ? `Participants included ${speakers.join(', ')}.`
        : 'Participants reviewed project updates.';
      const highlight = keyPoints[0] ? ` Key discussion opened with: ${keyPoints[0]}` : '';
      const summary = `${meetingTitle}: Covered ${validSegments.length} transcript segment(s), resulting in ${decisions.length} decision(s) and ${actionItems.length} action item(s). ${participantSummary}${highlight}`;

      return meetingAnalysisResultSchema.parse({
        summary: summary.slice(0, 4000),
        keyPoints,
        decisions,
        actionItems,
      });
    },
  };
}

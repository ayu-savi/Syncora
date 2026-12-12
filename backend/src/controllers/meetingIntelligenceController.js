import { ApiError } from '../utils/ApiError.js';
import {
  audioTranscriptMetadataSchema,
  createTranscriptSegmentsBodySchema,
} from '../validators/meetingIntelligenceValidator.js';

export function createMeetingIntelligenceController(intelligenceService) {
  return {
    listTranscriptSegments: async (req, res) => {
      const result = await intelligenceService.listTranscriptSegments(
        req.params.meetingId,
        req.auth.userId,
        req.query,
      );
      return res.json({
        success: true,
        data: result,
      });
    },

    addTranscriptSegments: async (req, res) => {
      let payload;

      if (req.file) {
        const parsedMeta = audioTranscriptMetadataSchema.safeParse(req.body || {});
        if (!parsedMeta.success) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Validation failed', {
            body: parsedMeta.error.flatten().fieldErrors,
          });
        }
        payload = {
          audioFile: req.file,
          ...parsedMeta.data,
        };
      } else {
        const parsedBody = createTranscriptSegmentsBodySchema.safeParse(req.body);
        if (!parsedBody.success) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Validation failed', {
            body: parsedBody.error.flatten().fieldErrors,
          });
        }
        payload = parsedBody.data;
      }

      const result = await intelligenceService.addTranscriptSegments(
        req.params.meetingId,
        req.auth.userId,
        payload,
      );

      return res.status(201).json({
        success: true,
        data: result,
      });
    },

    getIntelligence: async (req, res) => {
      const result = await intelligenceService.getIntelligence(
        req.params.meetingId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: result,
      });
    },

    generateIntelligence: async (req, res) => {
      const result = await intelligenceService.generateIntelligence(
        req.params.meetingId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: result,
      });
    },

    approveActionItems: async (req, res) => {
      const result = await intelligenceService.approveActionItems(
        req.params.meetingId,
        req.auth.userId,
        req.body.items,
      );
      return res.status(201).json({
        success: true,
        data: result,
      });
    },

    dismissActionItem: async (req, res) => {
      const result = await intelligenceService.dismissActionItem(
        req.params.meetingId,
        req.params.itemId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: result,
      });
    },
  };
}

import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { aiRateLimiter } from '../middleware/rateLimiters.js';
import { handleOptionalAudioUpload } from '../middleware/upload.js';
import { validate } from '../middleware/validate.js';
import { createMeetingController } from '../controllers/meetingController.js';
import { createMeetingIntelligenceController } from '../controllers/meetingIntelligenceController.js';
import { defaultMeetingService } from '../services/meetingService.js';
import { defaultMeetingIntelligenceService } from '../services/meetingIntelligenceService.js';
import {
  meetingIdOnlyParamsSchema,
  updateMeetingSchema,
} from '../validators/meetingValidator.js';
import {
  actionItemParamsSchema,
  approveActionItemsBodySchema,
  generateIntelligenceBodySchema,
  listTranscriptSegmentsQuerySchema,
} from '../validators/meetingIntelligenceValidator.js';

export function createMeetingRoutes(
  meetingService = defaultMeetingService,
  intelligenceService = defaultMeetingIntelligenceService,
) {
  const router = Router();
  const controller = createMeetingController(meetingService);
  const intelligenceController = createMeetingIntelligenceController(intelligenceService);

  router.use(authenticate);

  router.get(
    '/:meetingId/participants',
    validate({ params: meetingIdOnlyParamsSchema }),
    controller.getParticipants,
  );

  router.get(
    '/:meetingId/artifacts',
    validate({ params: meetingIdOnlyParamsSchema }),
    controller.getArtifacts,
  );

  router.get(
    '/:meetingId/transcript/segments',
    validate({ params: meetingIdOnlyParamsSchema, query: listTranscriptSegmentsQuerySchema }),
    intelligenceController.listTranscriptSegments,
  );

  router.post(
    '/:meetingId/transcript/segments',
    aiRateLimiter,
    validate({ params: meetingIdOnlyParamsSchema }),
    handleOptionalAudioUpload('audio'),
    intelligenceController.addTranscriptSegments,
  );

  router.get(
    '/:meetingId/intelligence',
    validate({ params: meetingIdOnlyParamsSchema }),
    intelligenceController.getIntelligence,
  );

  router.post(
    '/:meetingId/intelligence/generate',
    aiRateLimiter,
    validate({ params: meetingIdOnlyParamsSchema, body: generateIntelligenceBodySchema }),
    intelligenceController.generateIntelligence,
  );

  router.post(
    '/:meetingId/action-items/approve',
    validate({ params: meetingIdOnlyParamsSchema, body: approveActionItemsBodySchema }),
    intelligenceController.approveActionItems,
  );

  router.post(
    '/:meetingId/action-items/:itemId/dismiss',
    validate({ params: actionItemParamsSchema }),
    intelligenceController.dismissActionItem,
  );

  router.get(
    '/:meetingId',
    validate({ params: meetingIdOnlyParamsSchema }),
    controller.get,
  );

  router.patch(
    '/:meetingId',
    validate({ params: meetingIdOnlyParamsSchema, body: updateMeetingSchema }),
    controller.update,
  );

  router.delete(
    '/:meetingId',
    validate({ params: meetingIdOnlyParamsSchema }),
    controller.delete,
  );

  router.post(
    '/:meetingId/join',
    validate({ params: meetingIdOnlyParamsSchema }),
    controller.join,
  );

  router.post(
    '/:meetingId/leave',
    validate({ params: meetingIdOnlyParamsSchema }),
    controller.leave,
  );

  return router;
}

export const meetingRoutes = createMeetingRoutes();

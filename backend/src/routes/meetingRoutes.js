import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { createMeetingController } from '../controllers/meetingController.js';
import { defaultMeetingService } from '../services/meetingService.js';
import {
  meetingIdOnlyParamsSchema,
  updateMeetingSchema,
} from '../validators/meetingValidator.js';

export function createMeetingRoutes(meetingService = defaultMeetingService) {
  const router = Router();
  const controller = createMeetingController(meetingService);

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

import { Router } from 'express';
import { createWorkspaceController } from '../controllers/workspaceController.js';
import { createMessageController } from '../controllers/messageController.js';
import { createNoteController } from '../controllers/noteController.js';
import { createTaskController } from '../controllers/taskController.js';
import { createFileController } from '../controllers/fileController.js';
import { authenticate } from '../middleware/authenticate.js';
import { aiRateLimiter, uploadRateLimiter } from '../middleware/rateLimiters.js';
import { handleFileUpload } from '../middleware/upload.js';
import { validate } from '../middleware/validate.js';
import { createWorkspaceService } from '../services/workspaceService.js';
import { createMessageService } from '../services/messageService.js';
import { createNoteService } from '../services/noteService.js';
import { createTaskService } from '../services/taskService.js';
import { createFileService } from '../services/fileService.js';
import { createWhiteboardService } from '../services/whiteboardService.js';
import { createWhiteboardController } from '../controllers/whiteboardController.js';
import { createActivityService } from '../services/activityService.js';
import { createActivityController } from '../controllers/activityController.js';
import {
  addMemberSchema,
  createWorkspaceSchema,
  inviteMemberSchema,
  memberIdParamsSchema,
  respondInvitationSchema,
  updateMemberRoleSchema,
  updateWorkspaceSchema,
  workspaceIdParamsSchema,
  workspaceSearchQuerySchema,
} from '../validators/workspaceValidator.js';
import { defaultWorkspaceInsightsService } from '../services/workspaceInsightsService.js';
import { createWorkspaceInsightsController } from '../controllers/workspaceInsightsController.js';
import {
  listMessagesQuerySchema,
  sendMessageSchema,
} from '../validators/messageValidator.js';
import {
  createNoteSchema,
  listNotesQuerySchema,
  noteIdParamsSchema,
  updateNoteSchema,
} from '../validators/noteValidator.js';
import {
  createTaskSchema,
  listTasksQuerySchema,
  taskIdParamsSchema,
  updateTaskSchema,
} from '../validators/taskValidator.js';
import {
  fileIdParamsSchema,
  listFilesQuerySchema,
} from '../validators/fileValidator.js';
import {
  createWhiteboardSchema,
  updateWhiteboardStateSchema,
  whiteboardIdParamsSchema,
} from '../validators/whiteboardValidator.js';
import {
  listActivitiesQuerySchema,
} from '../validators/activityValidator.js';
import { createMeetingService } from '../services/meetingService.js';
import { createMeetingController } from '../controllers/meetingController.js';
import {
  createMeetingSchema,
  listMeetingsQuerySchema,
  meetingIdParamsSchema,
} from '../validators/meetingValidator.js';

const controller = createWorkspaceController(createWorkspaceService());
const messageController = createMessageController(createMessageService());
const noteController = createNoteController(createNoteService());
const taskController = createTaskController(createTaskService());
const fileController = createFileController(createFileService());
const whiteboardController = createWhiteboardController(createWhiteboardService());
const activityController = createActivityController(createActivityService());
const meetingController = createMeetingController(createMeetingService());
const insightsController = createWorkspaceInsightsController(defaultWorkspaceInsightsService);


export const workspaceRoutes = Router();

workspaceRoutes.use(authenticate);
workspaceRoutes.post('/', validate({ body: createWorkspaceSchema }), controller.create);
workspaceRoutes.get('/', controller.list);
workspaceRoutes.get('/invitations', controller.listInvitations);
workspaceRoutes.get(
  '/:workspaceId',
  validate({ params: workspaceIdParamsSchema }),
  controller.get,
);
workspaceRoutes.post(
  '/:workspaceId/invitations',
  validate({ params: workspaceIdParamsSchema, body: inviteMemberSchema }),
  controller.inviteMember,
);
workspaceRoutes.post(
  '/:workspaceId/invitations/respond',
  validate({ params: workspaceIdParamsSchema, body: respondInvitationSchema }),
  controller.respondInvitation,
);
workspaceRoutes.get(
  '/:workspaceId/insights',
  aiRateLimiter,
  validate({ params: workspaceIdParamsSchema }),
  insightsController.getInsights,
);
workspaceRoutes.get(
  '/:workspaceId/search',
  validate({ params: workspaceIdParamsSchema, query: workspaceSearchQuerySchema }),
  insightsController.search,
);
workspaceRoutes.patch(
  '/:workspaceId',
  validate({ params: workspaceIdParamsSchema, body: updateWorkspaceSchema }),
  controller.update,
);
workspaceRoutes.delete(
  '/:workspaceId',
  validate({ params: workspaceIdParamsSchema }),
  controller.delete,
);

workspaceRoutes.get(
  '/:workspaceId/members',
  validate({ params: workspaceIdParamsSchema }),
  controller.listMembers,
);
workspaceRoutes.post(
  '/:workspaceId/members',
  validate({ params: workspaceIdParamsSchema, body: addMemberSchema }),
  controller.addMember,
);
workspaceRoutes.patch(
  '/:workspaceId/members/:memberId',
  validate({ params: memberIdParamsSchema, body: updateMemberRoleSchema }),
  controller.updateMemberRole,
);
workspaceRoutes.delete(
  '/:workspaceId/members/:memberId',
  validate({ params: memberIdParamsSchema }),
  controller.removeMember,
);

workspaceRoutes.get(
  '/:workspaceId/messages',
  validate({ params: workspaceIdParamsSchema, query: listMessagesQuerySchema }),
  messageController.list,
);
workspaceRoutes.post(
  '/:workspaceId/messages',
  validate({ params: workspaceIdParamsSchema, body: sendMessageSchema }),
  messageController.create,
);

workspaceRoutes.get(
  '/:workspaceId/notes',
  validate({ params: workspaceIdParamsSchema, query: listNotesQuerySchema }),
  noteController.list,
);
workspaceRoutes.post(
  '/:workspaceId/notes',
  validate({ params: workspaceIdParamsSchema, body: createNoteSchema }),
  noteController.create,
);
workspaceRoutes.get(
  '/:workspaceId/notes/:noteId',
  validate({ params: noteIdParamsSchema }),
  noteController.get,
);
workspaceRoutes.patch(
  '/:workspaceId/notes/:noteId',
  validate({ params: noteIdParamsSchema, body: updateNoteSchema }),
  noteController.update,
);
workspaceRoutes.delete(
  '/:workspaceId/notes/:noteId',
  validate({ params: noteIdParamsSchema }),
  noteController.delete,
);

workspaceRoutes.get(
  '/:workspaceId/tasks',
  validate({ params: workspaceIdParamsSchema, query: listTasksQuerySchema }),
  taskController.list,
);
workspaceRoutes.post(
  '/:workspaceId/tasks',
  validate({ params: workspaceIdParamsSchema, body: createTaskSchema }),
  taskController.create,
);
workspaceRoutes.get(
  '/:workspaceId/tasks/:taskId',
  validate({ params: taskIdParamsSchema }),
  taskController.get,
);
workspaceRoutes.patch(
  '/:workspaceId/tasks/:taskId',
  validate({ params: taskIdParamsSchema, body: updateTaskSchema }),
  taskController.update,
);
workspaceRoutes.delete(
  '/:workspaceId/tasks/:taskId',
  validate({ params: taskIdParamsSchema }),
  taskController.delete,
);

workspaceRoutes.get(
  '/:workspaceId/files',
  validate({ params: workspaceIdParamsSchema, query: listFilesQuerySchema }),
  fileController.list,
);
workspaceRoutes.post(
  '/:workspaceId/files',
  uploadRateLimiter,
  validate({ params: workspaceIdParamsSchema }),
  handleFileUpload('file'),
  fileController.upload,
);
workspaceRoutes.get(
  '/:workspaceId/files/:fileId',
  validate({ params: fileIdParamsSchema }),
  fileController.get,
);
workspaceRoutes.get(
  '/:workspaceId/files/:fileId/download',
  validate({ params: fileIdParamsSchema }),
  fileController.download,
);
workspaceRoutes.delete(
  '/:workspaceId/files/:fileId',
  validate({ params: fileIdParamsSchema }),
  fileController.delete,
);

workspaceRoutes.get(
  '/:workspaceId/whiteboards',
  validate({ params: workspaceIdParamsSchema }),
  whiteboardController.list,
);
workspaceRoutes.post(
  '/:workspaceId/whiteboards',
  validate({ params: workspaceIdParamsSchema, body: createWhiteboardSchema }),
  whiteboardController.create,
);
workspaceRoutes.get(
  '/:workspaceId/whiteboards/:whiteboardId',
  validate({ params: whiteboardIdParamsSchema }),
  whiteboardController.get,
);
workspaceRoutes.put(
  '/:workspaceId/whiteboards/:whiteboardId/state',
  validate({ params: whiteboardIdParamsSchema, body: updateWhiteboardStateSchema }),
  whiteboardController.updateState,
);
workspaceRoutes.post(
  '/:workspaceId/whiteboards/:whiteboardId/clear',
  validate({ params: whiteboardIdParamsSchema }),
  whiteboardController.clear,
);
workspaceRoutes.get(
  '/:workspaceId/whiteboard',
  validate({ params: workspaceIdParamsSchema }),
  whiteboardController.getDefault,
);
workspaceRoutes.put(
  '/:workspaceId/whiteboard',
  validate({ params: workspaceIdParamsSchema, body: updateWhiteboardStateSchema }),
  whiteboardController.updateDefaultState,
);

workspaceRoutes.get(
  '/:workspaceId/activity',
  validate({ params: workspaceIdParamsSchema, query: listActivitiesQuerySchema }),
  activityController.list,
);
workspaceRoutes.get(
  '/:workspaceId/activities',
  validate({ params: workspaceIdParamsSchema, query: listActivitiesQuerySchema }),
  activityController.list,
);

workspaceRoutes.get(
  '/:workspaceId/meetings',
  validate({ params: workspaceIdParamsSchema, query: listMeetingsQuerySchema }),
  meetingController.list,
);
workspaceRoutes.post(
  '/:workspaceId/meetings',
  validate({ params: workspaceIdParamsSchema, body: createMeetingSchema }),
  meetingController.create,
);
workspaceRoutes.get(
  '/:workspaceId/meetings/:meetingId',
  validate({ params: meetingIdParamsSchema }),
  meetingController.get,
);

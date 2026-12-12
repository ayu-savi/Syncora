export function createMeetingController(meetingService) {
  return {
    create: async (req, res) => {
      const meeting = await meetingService.createMeeting(
        req.params.workspaceId,
        req.auth.userId,
        req.body,
      );
      return res.status(201).json({
        success: true,
        data: { meeting },
      });
    },

    list: async (req, res) => {
      const result = await meetingService.listMeetings(
        req.params.workspaceId,
        req.auth.userId,
        req.query,
      );
      return res.json({
        success: true,
        data: result,
      });
    },

    get: async (req, res) => {
      const meeting = await meetingService.getMeeting(
        req.params.meetingId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { meeting },
      });
    },

    update: async (req, res) => {
      const meeting = await meetingService.updateMeeting(
        req.params.meetingId,
        req.auth.userId,
        req.body,
      );
      return res.json({
        success: true,
        data: { meeting },
      });
    },

    delete: async (req, res) => {
      await meetingService.deleteMeeting(
        req.params.meetingId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { message: 'Meeting deleted successfully' },
      });
    },

    getParticipants: async (req, res) => {
      const participants = await meetingService.listMeetingParticipants(
        req.params.meetingId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { participants },
      });
    },

    getArtifacts: async (req, res) => {
      const artifacts = await meetingService.getMeetingArtifacts(
        req.params.meetingId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: artifacts,
      });
    },

    join: async (req, res) => {
      const result = await meetingService.joinMeeting(
        req.params.meetingId,
        req.auth.userId,
      );
      return res.status(200).json({
        success: true,
        data: result,
      });
    },

    leave: async (req, res) => {
      const result = await meetingService.leaveMeeting(
        req.params.meetingId,
        req.auth.userId,
      );
      return res.status(200).json({
        success: true,
        data: result,
      });
    },
  };
}

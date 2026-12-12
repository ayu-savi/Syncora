export function createActivityController(activityService) {
  return {
    list: async (req, res) => {
      const result = await activityService.listActivities(
        req.params.workspaceId,
        req.auth.userId,
        req.query,
      );
      return res.json({
        success: true,
        data: result,
      });
    },
  };
}


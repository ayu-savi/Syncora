export function createWorkspaceInsightsController(insightsService) {
  return {
    getInsights: async (req, res) => {
      const result = await insightsService.getInsights(
        req.params.workspaceId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: result,
      });
    },

    search: async (req, res) => {
      const result = await insightsService.searchWorkspace(
        req.params.workspaceId,
        req.auth.userId,
        req.query.q,
      );
      return res.json({
        success: true,
        data: result,
      });
    },
  };
}

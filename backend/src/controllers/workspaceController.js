export function createWorkspaceController(workspaceService) {
  return {
    create: async (req, res) => {
      const workspace = await workspaceService.create(req.body, req.auth.userId);
      return res.status(201).json({
        success: true,
        data: { workspace },
      });
    },

    list: async (req, res) => {
      const workspaces = await workspaceService.listForUser(req.auth.userId);
      return res.json({
        success: true,
        data: { workspaces },
      });
    },

    get: async (req, res) => {
      const workspace = await workspaceService.getForUser(
        req.params.workspaceId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { workspace },
      });
    },

    update: async (req, res) => {
      const workspace = await workspaceService.update(
        req.params.workspaceId,
        req.body,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { workspace },
      });
    },

    delete: async (req, res) => {
      await workspaceService.delete(req.params.workspaceId, req.auth.userId);
      return res.json({
        success: true,
        data: { message: 'Workspace deleted successfully' },
      });
    },

    listMembers: async (req, res) => {
      const members = await workspaceService.listMembers(
        req.params.workspaceId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { members },
      });
    },

    addMember: async (req, res) => {
      const member = await workspaceService.addMember(
        req.params.workspaceId,
        req.body,
        req.auth.userId,
      );
      return res.status(201).json({
        success: true,
        data: { member },
      });
    },

    updateMemberRole: async (req, res) => {
      const member = await workspaceService.updateMemberRole(
        req.params.workspaceId,
        req.params.memberId,
        req.body,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { member },
      });
    },

    removeMember: async (req, res) => {
      await workspaceService.removeMember(
        req.params.workspaceId,
        req.params.memberId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { message: 'Member removed successfully' },
      });
    },

    inviteMember: async (req, res) => {
      const invitation = await workspaceService.inviteMember(
        req.params.workspaceId,
        req.body,
        req.auth.userId,
      );
      return res.status(201).json({
        success: true,
        data: { invitation },
      });
    },

    listInvitations: async (req, res) => {
      const invitations = await workspaceService.listUserInvitations(req.auth.userId);
      return res.json({
        success: true,
        data: { invitations },
      });
    },

    respondInvitation: async (req, res) => {
      const result = await workspaceService.respondToInvitation(
        req.params.workspaceId,
        req.auth.userId,
        req.body.action,
      );
      return res.json({
        success: true,
        data: result,
      });
    },
  };
}


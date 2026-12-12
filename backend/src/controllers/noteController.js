export function createNoteController(noteService) {
  return {
    list: async (req, res) => {
      const notes = await noteService.listNotes(
        req.params.workspaceId,
        req.auth.userId,
        req.query,
      );
      return res.json({
        success: true,
        data: { notes },
      });
    },

    get: async (req, res) => {
      const note = await noteService.getNote(
        req.params.workspaceId,
        req.params.noteId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { note },
      });
    },

    create: async (req, res) => {
      const note = await noteService.createNote(
        req.params.workspaceId,
        req.auth.userId,
        req.body,
      );
      return res.status(201).json({
        success: true,
        data: { note },
      });
    },

    update: async (req, res) => {
      const note = await noteService.updateNote(
        req.params.workspaceId,
        req.params.noteId,
        req.auth.userId,
        req.body,
      );
      return res.json({
        success: true,
        data: { note },
      });
    },

    delete: async (req, res) => {
      await noteService.deleteNote(
        req.params.workspaceId,
        req.params.noteId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { message: 'Note deleted successfully' },
      });
    },
  };
}


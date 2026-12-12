export function createTaskController(taskService) {
  return {
    list: async (req, res) => {
      const tasks = await taskService.listTasks(
        req.params.workspaceId,
        req.auth.userId,
        req.query,
      );
      return res.json({
        success: true,
        data: { tasks },
      });
    },

    get: async (req, res) => {
      const task = await taskService.getTask(
        req.params.workspaceId,
        req.params.taskId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { task },
      });
    },

    create: async (req, res) => {
      const task = await taskService.createTask(
        req.params.workspaceId,
        req.auth.userId,
        req.body,
      );
      return res.status(201).json({
        success: true,
        data: { task },
      });
    },

    update: async (req, res) => {
      const task = await taskService.updateTask(
        req.params.workspaceId,
        req.params.taskId,
        req.auth.userId,
        req.body,
      );
      return res.json({
        success: true,
        data: { task },
      });
    },

    delete: async (req, res) => {
      await taskService.deleteTask(
        req.params.workspaceId,
        req.params.taskId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { message: 'Task deleted successfully' },
      });
    },
  };
}


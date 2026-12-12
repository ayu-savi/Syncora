export function createFileController(fileService) {
  return {
    async list(req, res, next) {
      try {
        const result = await fileService.listFiles(
          req.params.workspaceId,
          req.auth.userId,
          req.query,
        );
        res.status(200).json({ success: true, data: result });
      } catch (err) {
        next(err);
      }
    },

    async get(req, res, next) {
      try {
        const result = await fileService.getFileMetadata(
          req.params.workspaceId,
          req.params.fileId,
          req.auth.userId,
        );
        res.status(200).json({ success: true, data: result });
      } catch (err) {
        next(err);
      }
    },

    async upload(req, res, next) {
      try {
        const result = await fileService.uploadFile(
          req.params.workspaceId,
          req.auth.userId,
          req.file,
          {
            sourceMeetingId: req.body?.sourceMeetingId,
            linkedMeetingId: req.body?.linkedMeetingId,
          },
        );
        res.status(201).json({ success: true, data: result });
      } catch (err) {
        next(err);
      }
    },

    async download(req, res, next) {
      try {
        const { file, stream } = await fileService.getFileForDownload(
          req.params.workspaceId,
          req.params.fileId,
          req.auth.userId,
        );

        const safeFilename = encodeURIComponent(file.filename);

        res.setHeader('Content-Type', file.mimeType || 'application/octet-stream');
        res.setHeader('Content-Length', file.sizeBytes);
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${safeFilename}"; filename*=UTF-8''${safeFilename}`,
        );
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'");

        stream.pipe(res);
      } catch (err) {
        next(err);
      }
    },

    async delete(req, res, next) {
      try {
        const result = await fileService.deleteFile(
          req.params.workspaceId,
          req.params.fileId,
          req.auth.userId,
        );
        res.status(200).json({ success: true, data: result });
      } catch (err) {
        next(err);
      }
    },
  };
}

import multer from 'multer';
import { ApiError } from '../utils/ApiError.js';
import { MAX_FILE_SIZE_BYTES } from '../validators/fileValidator.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
});

export function handleFileUpload(fieldName = 'file') {
  const single = upload.single(fieldName);

  return (req, res, next) => {
    single(req, res, (err) => {
      if (err) {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            return next(
              new ApiError(400, 'FILE_TOO_LARGE', 'File size exceeds maximum allowed limit of 10MB'),
            );
          }
          return next(new ApiError(400, 'UPLOAD_ERROR', err.message));
        }
        return next(err);
      }

      if (!req.file) {
        return next(new ApiError(400, 'NO_FILE_PROVIDED', 'A file is required for upload'));
      }

      next();
    });
  };
}


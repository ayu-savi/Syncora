import { ApiError } from '../utils/ApiError.js';

export function validate(schemas) {
  return (req, _res, next) => {
    const issues = [];

    for (const part of ['body', 'params', 'query']) {
      const schema = schemas[part];
      if (!schema) continue;

      const result = schema.safeParse(req[part]);
      if (!result.success) {
        issues.push(
          ...result.error.issues.map((issue) => ({
            path: [part, ...issue.path],
            message: issue.message,
          })),
        );
      } else {
        if (part === 'query') {
          Object.defineProperty(req, 'query', {
            value: result.data,
            writable: true,
            enumerable: true,
            configurable: true,
          });
        } else {
          req[part] = result.data;
        }
      }
    }

    if (issues.length > 0) {
      return next(new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed', issues));
    }

    return next();
  };
}

import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { app } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { env } from './config/env.js';
import { corsOriginValidator } from './config/cors.js';
import { logger } from './config/logger.js';
import { createSocketAuthenticationMiddleware } from './socket/middleware/authenticateSocket.js';
import { setSocketServer, registerSocketHandlers } from './socket/socketService.js';
import { createMessageService } from './services/messageService.js';
import { createWhiteboardService } from './services/whiteboardService.js';

const httpServer = createServer(app);
const socketServer = new Server(httpServer, {
  cors: {
    origin: corsOriginValidator,
    credentials: true,
  },
});

socketServer.use(createSocketAuthenticationMiddleware());
setSocketServer(socketServer);
registerSocketHandlers(
  socketServer,
  () => createMessageService(),
  () => createWhiteboardService(),
);

const shutdown = async (signal) => {
  logger.info({ signal }, 'Shutting down Syncora API');
  await new Promise((resolve) => socketServer.close(resolve));
  await disconnectDatabase();
};

process.once('SIGINT', () => {
  void shutdown('SIGINT').catch((error) => logger.error({ err: error }, 'Shutdown failed'));
});
process.once('SIGTERM', () => {
  void shutdown('SIGTERM').catch((error) => logger.error({ err: error }, 'Shutdown failed'));
});

try {
  await connectDatabase();
} catch {
  logger.warn('API will start with database health reported as degraded');
}

httpServer.listen(env.PORT, () => {
  logger.info({ port: env.PORT, environment: env.NODE_ENV }, 'Syncora API listening');
});

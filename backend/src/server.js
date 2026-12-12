import { createServer } from 'node:http';
import { createAdapter } from '@socket.io/redis-adapter';
import { createClient } from 'redis';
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

let redisPubClient = null;
let redisSubClient = null;

if (env.REDIS_URL) {
  try {
    redisPubClient = createClient({ url: env.REDIS_URL });
    redisSubClient = redisPubClient.duplicate();

    redisPubClient.on('error', (err) => {
      logger.error({ err }, 'Redis pub client error');
    });
    redisSubClient.on('error', (err) => {
      logger.error({ err }, 'Redis sub client error');
    });

    await Promise.all([redisPubClient.connect(), redisSubClient.connect()]);
    socketServer.adapter(createAdapter(redisPubClient, redisSubClient));
    logger.info('Socket.IO Redis adapter configured');
  } catch (err) {
    logger.warn({ err }, 'Failed to connect Redis adapter; falling back to in-memory Socket.IO adapter');
    redisPubClient = null;
    redisSubClient = null;
  }
}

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
  await Promise.all([
    redisPubClient?.quit?.().catch(() => {}),
    redisSubClient?.quit?.().catch(() => {}),
  ]);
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

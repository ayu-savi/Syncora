import { MongoMemoryServer } from 'mongodb-memory-server';

const mongod = await MongoMemoryServer.create({
  instance: {
    port: 27017,
    dbName: 'syncora',
  },
});

console.log('MongoDB Development Server listening at', mongod.getUri());

process.on('SIGINT', async () => {
  await mongod.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  await mongod.stop();
  process.exit(0);
});


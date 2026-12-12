import mongoose from 'mongoose';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

const MONGO_URI = 'mongodb://127.0.0.1:27017/syncora';

function hashRefreshToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function run() {
  await mongoose.connect(MONGO_URI);
  console.log('Connected to dev db');

  const { User } = await import('../src/models/User.js');
  const { Workspace } = await import('../src/models/Workspace.js');
  const { WorkspaceMember } = await import('../src/models/WorkspaceMember.js');
  const { Session } = await import('../src/models/Session.js');

  const workspaceId = '6ad520831fab5d5d6b3885f0';
  const workspace = await Workspace.findById(workspaceId);
  if (!workspace) {
    console.error('Workspace not found:', workspaceId);
    process.exit(1);
  }
  console.log('Found workspace:', workspace.name);

  // User 1 (Owner)
  const user1 = await User.findOne({ email: 'kesarwaniayushi981@gmail.com' });
  if (!user1) {
    console.error('User 1 not found');
    process.exit(1);
  }
  console.log('User 1:', user1.name, user1.email, String(user1._id));

  // User 2 (Collaborator)
  let user2 = await User.findOne({ email: 'collaborator@syncora.test' });
  if (!user2) {
    const passwordHash = await bcrypt.hash('TestPassword123!', 10);
    user2 = await User.create({
      name: 'Sam Collaborator',
      email: 'collaborator@syncora.test',
      passwordHash,
    });
    console.log('Created User 2:', user2.name, user2.email, String(user2._id));
  } else {
    console.log('Found User 2:', user2.name, user2.email, String(user2._id));
  }

  // Ensure User 2 is member of workspace
  let member2 = await WorkspaceMember.findOne({ workspaceId, userId: user2._id });
  if (!member2) {
    member2 = await WorkspaceMember.create({
      workspaceId,
      userId: user2._id,
      role: 'member',
      joinedAt: new Date(),
    });
    console.log('Added User 2 as member of workspace');
  } else {
    console.log('User 2 is already a member');
  }

  // Create valid sessions for both users
  const token1 = crypto.randomBytes(32).toString('base64url');
  const token2 = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  await Session.create({
    userId: user1._id,
    refreshTokenHash: hashRefreshToken(token1),
    expiresAt,
  });

  await Session.create({
    userId: user2._id,
    refreshTokenHash: hashRefreshToken(token2),
    expiresAt,
  });

  console.log('SETUP_COMPLETE');
  console.log(JSON.stringify({
    workspaceId,
    user1: { id: String(user1._id), name: user1.name, email: user1.email, refreshToken: token1 },
    user2: { id: String(user2._id), name: user2.name, email: user2.email, refreshToken: token2 },
  }));

  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

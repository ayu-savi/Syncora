import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { Server } from 'socket.io';
import { io as createClient } from 'socket.io-client';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'webrtc-signaling-test-signing-secret-32-chars';

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { Meeting },
  { MeetingParticipant },
  { User },
  { Workspace },
  { WorkspaceMember },
  { createSocketAuthenticationMiddleware },
  { setSocketServer, registerSocketHandlers, clearMeetingPresence },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/Meeting.js'),
  import('../models/MeetingParticipant.js'),
  import('../models/User.js'),
  import('../models/Workspace.js'),
  import('../models/WorkspaceMember.js'),
  import('../socket/middleware/authenticateSocket.js'),
  import('../socket/socketService.js'),
]);

const testPassword = 'correct horse battery staple';
let mongoServer;
let httpServer;
let socketServer;
let socketServerUrl;

async function registerUser(email, name = 'Test User') {
  const response = await request(app)
    .post('/api/auth/register')
    .send({ name, email, password: testPassword });
  assert.equal(response.status, 201);
  const user = response.body.data.user;
  const normalizedId = String(user.id || user._id);
  user.id = normalizedId;
  user._id = normalizedId;
  return {
    accessToken: response.body.data.accessToken,
    user,
  };
}

function authorizedRequest(method, path, accessToken) {
  return request(app)[method](path).set('Authorization', `Bearer ${accessToken}`);
}

function connectSocket(accessToken) {
  return new Promise((resolve, reject) => {
    const socket = createClient(socketServerUrl, {
      auth: { accessToken },
      reconnection: false,
      timeout: 3000,
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (error) => {
      socket.close();
      reject(error);
    });
  });
}

function waitForEvent(socket, eventName, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timeout waiting for event '${eventName}' after ${timeoutMs}ms`));
    }, timeoutMs);

    socket.once(eventName, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

function emitWithAck(socket, eventName, payload, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timeout waiting for ack on '${eventName}' after ${timeoutMs}ms`));
    }, timeoutMs);

    socket.emit(eventName, payload, (ack) => {
      clearTimeout(timer);
      resolve(ack);
    });
  });
}

async function createFixture() {
  const owner = await registerUser(`owner_${Date.now()}_${Math.random()}@example.com`, 'Meeting Host');
  const member = await registerUser(`member_${Date.now()}_${Math.random()}@example.com`, 'Meeting Attendee');
  const nonParticipant = await registerUser(`nonpart_${Date.now()}_${Math.random()}@example.com`, 'Idle Member');
  const outsider = await registerUser(`outsider_${Date.now()}_${Math.random()}@example.com`, 'Outsider');

  const wsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'WebRTC Signaling Workspace' });
  assert.equal(wsRes.status, 201);
  const workspaceId = wsRes.body.data.workspace._id;

  // Add member and nonParticipant to workspace
  await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: member.user.email, role: 'member' });
  await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: nonParticipant.user.email, role: 'member' });

  // Create an instant live meeting
  const meetRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken)
    .send({ title: 'Signaling Live Session' });
  assert.equal(meetRes.status, 201);
  const meetingId = meetRes.body.data.meeting._id;

  return { owner, member, nonParticipant, outsider, workspaceId, meetingId };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri());

  httpServer = createServer(app);
  socketServer = new Server(httpServer, {
    cors: { origin: '*' },
  });

  socketServer.use(createSocketAuthenticationMiddleware());
  registerSocketHandlers(socketServer, () => ({}), () => ({}));
  setSocketServer(socketServer);

  await new Promise((resolve) => {
    httpServer.listen(0, () => {
      const { port } = httpServer.address();
      socketServerUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise((resolve) => socketServer.close(resolve));
  await new Promise((resolve) => httpServer.close(resolve));
  await disconnectDatabase();
  await mongoServer?.stop();
});

beforeEach(async () => {
  clearMeetingPresence();
  await Promise.all([
    Meeting.deleteMany({}),
    MeetingParticipant.deleteMany({}),
    Workspace.deleteMany({}),
    WorkspaceMember.deleteMany({}),
    User.deleteMany({}),
  ]);
});

test('WebRTC Peer Signaling Foundation — Phase 5.2B', async (t) => {
  await t.test('targeted offer, answer, and ICE candidate exchange between two meeting participants', async () => {
    const { owner, member, meetingId } = await createFixture();

    const ownerSocket = await connectSocket(owner.accessToken);
    const memberSocket = await connectSocket(member.accessToken);

    try {
      // 1. Owner joins meeting room
      const ownerJoinAck = await emitWithAck(ownerSocket, 'meeting:join', { meetingId });
      assert.equal(ownerJoinAck.success, true);

      // Setup listener for peer-joined on owner socket before member joins
      const peerJoinedPromise = waitForEvent(ownerSocket, 'webrtc:peer-joined');

      // 2. Member joins meeting room
      const memberJoinAck = await emitWithAck(memberSocket, 'meeting:join', { meetingId });
      assert.equal(memberJoinAck.success, true);

      // Verify owner received peer-joined event
      const peerJoinedData = await peerJoinedPromise;
      assert.equal(peerJoinedData.meetingId, meetingId);
      assert.equal(peerJoinedData.userId, member.user._id);

      // 3. Owner sends targeted WebRTC offer to Member
      const offerPayload = {
        meetingId,
        targetUserId: member.user._id,
        offer: {
          type: 'offer',
          sdp: 'v=0\r\no=- 4611731400 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=sendrecv',
        },
      };

      const memberOfferPromise = waitForEvent(memberSocket, 'webrtc:offer');
      const offerAck = await emitWithAck(ownerSocket, 'webrtc:offer', offerPayload);
      assert.equal(offerAck.success, true);
      assert.equal(offerAck.targetUserId, member.user._id);

      const receivedOffer = await memberOfferPromise;
      assert.equal(receivedOffer.meetingId, meetingId);
      assert.equal(receivedOffer.senderUserId, owner.user._id);
      assert.equal(receivedOffer.offer.type, 'offer');
      assert.equal(receivedOffer.offer.sdp, offerPayload.offer.sdp);

      // 4. Member sends targeted WebRTC answer back to Owner
      const answerPayload = {
        meetingId,
        targetUserId: owner.user._id,
        answer: {
          type: 'answer',
          sdp: 'v=0\r\no=- 4611731401 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=sendrecv',
        },
      };

      const ownerAnswerPromise = waitForEvent(ownerSocket, 'webrtc:answer');
      const answerAck = await emitWithAck(memberSocket, 'webrtc:answer', answerPayload);
      assert.equal(answerAck.success, true);
      assert.equal(answerAck.targetUserId, owner.user._id);

      const receivedAnswer = await ownerAnswerPromise;
      assert.equal(receivedAnswer.meetingId, meetingId);
      assert.equal(receivedAnswer.senderUserId, member.user._id);
      assert.equal(receivedAnswer.answer.type, 'answer');
      assert.equal(receivedAnswer.answer.sdp, answerPayload.answer.sdp);

      // 5. Exchange ICE candidates
      const candidatePayload = {
        meetingId,
        targetUserId: member.user._id,
        candidate: {
          candidate: 'candidate:842163049 1 udp 1677729535 192.168.1.100 54321 typ srflx',
          sdpMid: '0',
          sdpMLineIndex: 0,
        },
      };

      const memberCandidatePromise = waitForEvent(memberSocket, 'webrtc:ice-candidate');
      const candAck = await emitWithAck(ownerSocket, 'webrtc:ice-candidate', candidatePayload);
      assert.equal(candAck.success, true);

      const receivedCandidate = await memberCandidatePromise;
      assert.equal(receivedCandidate.meetingId, meetingId);
      assert.equal(receivedCandidate.senderUserId, owner.user._id);
      assert.equal(receivedCandidate.candidate.candidate, candidatePayload.candidate.candidate);

      // 6. Null end-of-candidates candidate is supported
      const nullCandPayload = {
        meetingId,
        targetUserId: owner.user._id,
        candidate: null,
      };

      const ownerNullCandPromise = waitForEvent(ownerSocket, 'webrtc:ice-candidate');
      const nullCandAck = await emitWithAck(memberSocket, 'webrtc:ice-candidate', nullCandPayload);
      assert.equal(nullCandAck.success, true);

      const receivedNullCandidate = await ownerNullCandPromise;
      assert.equal(receivedNullCandidate.meetingId, meetingId);
      assert.equal(receivedNullCandidate.senderUserId, member.user._id);
      assert.equal(receivedNullCandidate.candidate, null);
    } finally {
      ownerSocket.close();
      memberSocket.close();
    }
  });

  await t.test('rejects signaling to self with SELF_SIGNALING_DISALLOWED', async () => {
    const { owner, meetingId } = await createFixture();
    const ownerSocket = await connectSocket(owner.accessToken);

    try {
      await emitWithAck(ownerSocket, 'meeting:join', { meetingId });

      const selfOffer = {
        meetingId,
        targetUserId: owner.user._id,
        offer: { type: 'offer', sdp: 'v=0\r\ntest' },
      };

      const ack = await emitWithAck(ownerSocket, 'webrtc:offer', selfOffer);
      assert.equal(ack.success, false);
      assert.equal(ack.code, 'SELF_SIGNALING_DISALLOWED');
    } finally {
      ownerSocket.close();
    }
  });

  await t.test('rejects signaling when caller is not in meeting room', async () => {
    const { owner, member, meetingId } = await createFixture();
    const ownerSocket = await connectSocket(owner.accessToken);
    const memberSocket = await connectSocket(member.accessToken);

    try {
      // Member joins meeting, but owner has NOT joined yet
      await emitWithAck(memberSocket, 'meeting:join', { meetingId });

      const offer = {
        meetingId,
        targetUserId: member.user._id,
        offer: { type: 'offer', sdp: 'v=0\r\ntest' },
      };

      const ack = await emitWithAck(ownerSocket, 'webrtc:offer', offer);
      assert.equal(ack.success, false);
      assert.equal(ack.code, 'NOT_IN_MEETING');
    } finally {
      ownerSocket.close();
      memberSocket.close();
    }
  });

  await t.test('rejects signaling when target is not an active participant in meeting', async () => {
    const { owner, nonParticipant, meetingId } = await createFixture();
    const ownerSocket = await connectSocket(owner.accessToken);

    try {
      await emitWithAck(ownerSocket, 'meeting:join', { meetingId });

      // nonParticipant is in workspace but has NOT joined this meeting
      const offer = {
        meetingId,
        targetUserId: nonParticipant.user._id,
        offer: { type: 'offer', sdp: 'v=0\r\ntest' },
      };

      const ack = await emitWithAck(ownerSocket, 'webrtc:offer', offer);
      assert.equal(ack.success, false);
      assert.equal(ack.code, 'TARGET_NOT_ACTIVE');
    } finally {
      ownerSocket.close();
    }
  });

  await t.test('rejects malformed and oversized signaling payloads', async () => {
    const { owner, member, meetingId } = await createFixture();
    const ownerSocket = await connectSocket(owner.accessToken);
    const memberSocket = await connectSocket(member.accessToken);

    try {
      await emitWithAck(ownerSocket, 'meeting:join', { meetingId });
      await emitWithAck(memberSocket, 'meeting:join', { meetingId });

      // Missing offer object
      const invalidOffer1 = await emitWithAck(ownerSocket, 'webrtc:offer', {
        meetingId,
        targetUserId: member.user._id,
      });
      assert.equal(invalidOffer1.success, false);
      assert.equal(invalidOffer1.code, 'VALIDATION_ERROR');

      // Invalid type in offer
      const invalidOffer2 = await emitWithAck(ownerSocket, 'webrtc:offer', {
        meetingId,
        targetUserId: member.user._id,
        offer: { type: 'invalid_type', sdp: 'v=0' },
      });
      assert.equal(invalidOffer2.success, false);
      assert.equal(invalidOffer2.code, 'VALIDATION_ERROR');

      // Oversized SDP (>64KB)
      const oversizedSdp = 'a'.repeat(65537);
      const invalidOffer3 = await emitWithAck(ownerSocket, 'webrtc:offer', {
        meetingId,
        targetUserId: member.user._id,
        offer: { type: 'offer', sdp: oversizedSdp },
      });
      assert.equal(invalidOffer3.success, false);
      assert.equal(invalidOffer3.code, 'VALIDATION_ERROR');

      // Oversized ICE candidate (>8KB)
      const oversizedCandidate = 'c'.repeat(8193);
      const invalidCand = await emitWithAck(ownerSocket, 'webrtc:ice-candidate', {
        meetingId,
        targetUserId: member.user._id,
        candidate: { candidate: oversizedCandidate },
      });
      assert.equal(invalidCand.success, false);
      assert.equal(invalidCand.code, 'VALIDATION_ERROR');
    } finally {
      ownerSocket.close();
      memberSocket.close();
    }
  });

  await t.test('broadcasts webrtc:peer-left when a participant leaves or disconnects', async () => {
    const { owner, member, meetingId } = await createFixture();
    const ownerSocket = await connectSocket(owner.accessToken);
    const memberSocket = await connectSocket(member.accessToken);

    try {
      await emitWithAck(ownerSocket, 'meeting:join', { meetingId });
      await emitWithAck(memberSocket, 'meeting:join', { meetingId });

      // Member leaves explicitly
      const peerLeftPromise = waitForEvent(ownerSocket, 'webrtc:peer-left');
      await emitWithAck(memberSocket, 'meeting:leave', { meetingId });

      const peerLeftData = await peerLeftPromise;
      assert.equal(peerLeftData.meetingId, meetingId);
      assert.equal(peerLeftData.userId, member.user._id);

      // Reconnect and test disconnect cleanup
      const memberSocket2 = await connectSocket(member.accessToken);
      await emitWithAck(memberSocket2, 'meeting:join', { meetingId });

      const peerLeftPromise2 = waitForEvent(ownerSocket, 'webrtc:peer-left');
      memberSocket2.close(); // abrupt socket disconnect

      const peerLeftData2 = await peerLeftPromise2;
      assert.equal(peerLeftData2.meetingId, meetingId);
      assert.equal(peerLeftData2.userId, member.user._id);
    } finally {
      ownerSocket.close();
      memberSocket.close();
    }
  });

  await t.test('rejects socket join and WebRTC signaling when meeting is ended', async () => {
    const { owner, member, workspaceId } = await createFixture();

    const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken)
      .send({ title: 'Ended Signaling Check' });
    const meetingId = createRes.body.data.meeting._id;

    // End meeting directly
    await authorizedRequest('patch', `/api/meetings/${meetingId}`, owner.accessToken)
      .send({ status: 'ended' });

    const memberSocket = await connectSocket(member.accessToken);
    try {
      const joinAck = await emitWithAck(memberSocket, 'meeting:join', { meetingId });
      assert.equal(joinAck.success, false);
      assert.equal(joinAck.error, 'Meeting has ended');

      // Signaling is rejected because member is not in meeting
      const offerAck = await emitWithAck(memberSocket, 'webrtc:offer', {
        meetingId,
        targetUserId: owner.user._id,
        offer: { type: 'offer', sdp: 'v=0' },
      });
      assert.equal(offerAck.success, false);
    } finally {
      memberSocket.close();
    }
  });

  await t.test('handles simultaneous meeting-end and participant socket leave safely', async () => {
    const { owner, member, meetingId } = await createFixture();
    const ownerSocket = await connectSocket(owner.accessToken);
    const memberSocket = await connectSocket(member.accessToken);

    try {
      await emitWithAck(ownerSocket, 'meeting:join', { meetingId });
      await emitWithAck(memberSocket, 'meeting:join', { meetingId });

      // Host ends meeting and member socket leaves concurrently
      const [endRes, leaveAck] = await Promise.all([
        authorizedRequest('patch', `/api/meetings/${meetingId}`, owner.accessToken)
          .send({ status: 'ended' }),
        emitWithAck(memberSocket, 'meeting:leave', { meetingId }),
      ]);

      assert.equal(endRes.status, 200);
      assert.equal(leaveAck.success, true);
    } finally {
      ownerSocket.close();
      memberSocket.close();
    }
  });

  await t.test('screen sharing: authorizes active participants, notifies late joiners, and cleans up on stop/leave/disconnect', async () => {
    const { owner, member, nonParticipant, outsider, meetingId } = await createFixture();
    const ownerSocket = await connectSocket(owner.accessToken);
    const memberSocket = await connectSocket(member.accessToken);
    const nonParticipantSocket = await connectSocket(nonParticipant.accessToken);
    const outsiderSocket = await connectSocket(outsider.accessToken);

    try {
      await emitWithAck(ownerSocket, 'meeting:join', { meetingId });

      // Non-participant & outsider cannot emit screen-share events
      const nonPartAck = await emitWithAck(nonParticipantSocket, 'webrtc:screen-share-started', { meetingId });
      assert.equal(nonPartAck.success, false);
      assert.equal(nonPartAck.code, 'NOT_IN_MEETING');

      const outsiderAck = await emitWithAck(outsiderSocket, 'webrtc:screen-share-started', { meetingId });
      assert.equal(outsiderAck.success, false);
      assert.equal(outsiderAck.code, 'NOT_IN_MEETING');

      // Owner joins and starts screen share; late-joining member receives active screenSharer
      const startAck = await emitWithAck(ownerSocket, 'webrtc:screen-share-started', { meetingId });
      assert.equal(startAck.success, true);
      assert.equal(startAck.screenSharer.userId, owner.user.id);

      const lateJoinStartedPromise = waitForEvent(memberSocket, 'webrtc:screen-share-started');
      const memberJoinAck = await emitWithAck(memberSocket, 'meeting:join', { meetingId });
      assert.equal(memberJoinAck.success, true);
      assert.equal(memberJoinAck.screenSharer.userId, owner.user.id);

      const lateStartedPayload = await lateJoinStartedPromise;
      assert.equal(lateStartedPayload.userId, owner.user.id);

      // Non-sharer member cannot clear owner's active screen share
      const stopOtherAck = await emitWithAck(memberSocket, 'webrtc:screen-share-stopped', { meetingId });
      assert.equal(stopOtherAck.success, true);

      // Owner explicitly stops screen share -> member receives stopped event
      const stoppedPromise = waitForEvent(memberSocket, 'webrtc:screen-share-stopped');
      const ownerStopAck = await emitWithAck(ownerSocket, 'webrtc:screen-share-stopped', { meetingId });
      assert.equal(ownerStopAck.success, true);
      const stoppedPayload = await stoppedPromise;
      assert.equal(stoppedPayload.userId, owner.user.id);

      // Member starts screen share then disconnects abruptly -> owner receives stopped event
      const ownerSawMemberShare = waitForEvent(ownerSocket, 'webrtc:screen-share-started');
      const memberStartAck = await emitWithAck(memberSocket, 'webrtc:screen-share-started', { meetingId });
      assert.equal(memberStartAck.success, true);
      assert.equal((await ownerSawMemberShare).userId, member.user.id);

      const ownerSawDisconnectStop = waitForEvent(ownerSocket, 'webrtc:screen-share-stopped');
      memberSocket.close();
      const disconnectStopped = await ownerSawDisconnectStop;
      assert.equal(disconnectStopped.userId, member.user.id);
    } finally {
      ownerSocket.close();
      memberSocket.close();
      nonParticipantSocket.close();
      outsiderSocket.close();
    }
  });
});

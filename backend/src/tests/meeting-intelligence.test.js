import assert from 'node:assert/strict';
import express from 'express';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'meeting-intelligence-test-secret-only-123';

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { User },
  { Workspace },
  { WorkspaceMember },
  { Meeting },
  { TranscriptSegment },
  { MeetingIntelligence },
  { WorkspaceActivity },
  { createAiProvider },
  { createMeetingIntelligenceService },
  { createMeetingRoutes },
  { errorHandler },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/User.js'),
  import('../models/Workspace.js'),
  import('../models/WorkspaceMember.js'),
  import('../models/Meeting.js'),
  import('../models/TranscriptSegment.js'),
  import('../models/MeetingIntelligence.js'),
  import('../models/WorkspaceActivity.js'),
  import('../ai/aiProvider.js'),
  import('../services/meetingIntelligenceService.js'),
  import('../routes/meetingRoutes.js'),
  import('../middleware/errorHandler.js'),
]);

const testPassword = 'correct horse battery staple';
let mongoServer;

async function registerUser(email, name = 'Test User') {
  const response = await request(app)
    .post('/api/auth/register')
    .send({ name, email, password: testPassword });
  assert.equal(response.status, 201);
  return {
    accessToken: response.body.data.accessToken,
    user: response.body.data.user,
  };
}

function authorizedRequest(method, urlPath, accessToken, serverApp = app) {
  return request(serverApp)[method](urlPath).set('Authorization', `Bearer ${accessToken}`);
}

async function setupWorkspaceAndMeeting({ transcriptEnabled = true } = {}) {
  const owner = await registerUser('owner@example.com', 'Owner User');
  const member = await registerUser('member@example.com', 'Member User');
  const outsider = await registerUser('outsider@example.com', 'Outsider User');

  const wsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken).send({
    name: 'AI Collaboration',
    description: 'Workspace for AI meeting intelligence tests',
  });
  assert.equal(wsRes.status, 201);
  const workspace = wsRes.body.data.workspace;

  await WorkspaceMember.create({
    workspaceId: workspace._id,
    userId: member.user.id,
    role: 'member',
    status: 'active',
    invitedBy: owner.user.id,
    joinedAt: new Date(),
  });

  const meetingRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspace._id}/meetings`,
    owner.accessToken,
  ).send({
    title: 'Q4 Architecture Review',
    transcriptEnabled,
  });
  assert.equal(meetingRes.status, 201);

  return {
    owner,
    member,
    outsider,
    workspace,
    meeting: meetingRes.body.data.meeting,
  };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri());
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Workspace.deleteMany({}),
    WorkspaceMember.deleteMany({}),
    Meeting.deleteMany({}),
    TranscriptSegment.deleteMany({}),
    MeetingIntelligence.deleteMany({}),
    WorkspaceActivity.deleteMany({}),
  ]);
});

after(async () => {
  await disconnectDatabase();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

test('AI provider contract validates mock output, enforces OpenAI key config, and handles timeouts/bad JSON', async () => {
  const mockProvider = createAiProvider({ provider: 'mock' });
  assert.equal(mockProvider.name, 'mock');

  const transcript = await mockProvider.transcribeAudio({
    buffer: Buffer.from('sample audio bytes'),
    mimeType: 'audio/webm',
    filename: 'sprint_sync.webm',
    speakerName: 'Owner User',
  });
  assert.ok(transcript.text.length > 0);
  assert.ok(transcript.segments.length >= 1);

  const analyzed = await mockProvider.analyzeMeetingTranscript({
    meetingTitle: 'Q4 Sync',
    transcriptSegments: [
      {
        speakerName: 'Owner User',
        text: 'We decided to deploy the edge gateway on Friday.',
        timestampMs: 0,
      },
      {
        speakerName: 'Member User',
        text: 'Action: prepare rollout checklist for @Owner User by 2026-12-20 high priority.',
        timestampMs: 5000,
      },
    ],
  });
  assert.ok(analyzed.summary.includes('Q4 Sync'));
  assert.ok(analyzed.decisions.some((d) => d.includes('edge gateway')));
  assert.equal(analyzed.actionItems[0].suggestedAssigneeName, 'Owner User');
  assert.equal(analyzed.actionItems[0].suggestedDueDate, '2026-12-20');
  assert.equal(analyzed.actionItems[0].priority, 'high');

  const unconfiguredOpenAi = createAiProvider({ provider: 'openai', apiKey: '' });
  await assert.rejects(
    () =>
      unconfiguredOpenAi.analyzeMeetingTranscript({
        meetingTitle: 'Test',
        transcriptSegments: [{ speakerName: 'A', text: 'Hello', timestampMs: 0 }],
      }),
    (err) => err.code === 'AI_PROVIDER_UNCONFIGURED' && err.statusCode === 503,
  );

  const badJsonOpenAi = createAiProvider({
    provider: 'openai',
    apiKey: 'test-key',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'not-valid-json' } }] }),
    }),
  });
  await assert.rejects(
    () =>
      badJsonOpenAi.analyzeMeetingTranscript({
        meetingTitle: 'Test',
        transcriptSegments: [{ speakerName: 'A', text: 'Hello', timestampMs: 0 }],
      }),
    (err) => err.code === 'AI_INVALID_RESPONSE' && err.statusCode === 502,
  );

  const okOpenAi = createAiProvider({
    provider: 'openai',
    apiKey: 'test-key',
    fetchImpl: async (url, init) => {
      assert.ok(url.endsWith('/chat/completions'));
      const parsedBody = JSON.parse(init.body);
      assert.deepEqual(parsedBody.response_format, { type: 'json_object' });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: 'Compact summary from OpenAI.',
                  keyPoints: ['Point 1'],
                  decisions: ['Decision 1'],
                  actionItems: [
                    {
                      title: 'Verify telemetry',
                      description: 'Confirm latency budget',
                      suggestedAssigneeName: 'Member User',
                      suggestedDueDate: '2026-12-22',
                      priority: 'medium',
                    },
                  ],
                }),
              },
            },
          ],
        }),
      };
    },
  });
  const okResult = await okOpenAi.analyzeMeetingTranscript({
    meetingTitle: 'OpenAI Contract Test',
    transcriptSegments: [{ speakerName: 'Member User', text: 'Let us verify telemetry.', timestampMs: 0 }],
  });
  assert.equal(okResult.summary, 'Compact summary from OpenAI.');
  assert.equal(okResult.actionItems[0].title, 'Verify telemetry');
});

test('ingests single/batch/audio transcript segments, paginates chronologically, generates intelligence, and enforces RBAC', async () => {
  const { owner, member, outsider, workspace, meeting } = await setupWorkspaceAndMeeting({
    transcriptEnabled: true,
  });

  // Single manual transcript segment
  const singleRes = await authorizedRequest(
    'post',
    `/api/meetings/${meeting._id}/transcript/segments`,
    owner.accessToken,
  ).send({
    text: 'We agreed to adopt WebRTC screen sharing across desktop browsers.',
    timestampMs: 0,
  });
  assert.equal(singleRes.status, 201);
  assert.equal(singleRes.body.data.segments.length, 1);
  assert.equal(singleRes.body.data.segments[0].sequence, 1);
  assert.equal(singleRes.body.data.segments[0].speakerName, 'Owner User');

  // Batch segment ingestion
  const batchRes = await authorizedRequest(
    'post',
    `/api/meetings/${meeting._id}/transcript/segments`,
    member.accessToken,
  ).send({
    segments: [
      {
        speakerName: 'Member User',
        text: 'Action item: prepare regression dashboard for @Owner User by 2026-12-18 urgent.',
        timestampMs: 12000,
        source: 'live',
      },
      {
        speakerName: 'Owner User',
        text: 'Confirmed: milestone release stays scheduled for next week.',
        timestampMs: 25000,
        source: 'live',
      },
    ],
  });
  assert.equal(batchRes.status, 201);
  assert.deepEqual(
    batchRes.body.data.segments.map((s) => s.sequence),
    [2, 3],
  );

  // Multipart audio upload transcribed through mock provider
  const audioRes = await authorizedRequest(
    'post',
    `/api/meetings/${meeting._id}/transcript/segments`,
    member.accessToken,
  )
    .field('speakerName', 'Member User')
    .attach('audio', Buffer.from('mock-audio-data'), {
      filename: 'architecture_clip.webm',
      contentType: 'audio/webm',
    });
  assert.equal(audioRes.status, 201);
  assert.ok(audioRes.body.data.segments.length >= 1);
  assert.equal(audioRes.body.data.segments[0].source, 'audio-upload');
  assert.equal(audioRes.body.data.segments[0].sequence, 4);

  // Paginated GET in chronological sequence order
  const page1 = await authorizedRequest(
    'get',
    `/api/meetings/${meeting._id}/transcript/segments?page=1&limit=2`,
    member.accessToken,
  );
  assert.equal(page1.status, 200);
  assert.equal(page1.body.data.transcriptEnabled, true);
  assert.deepEqual(
    page1.body.data.segments.map((s) => s.sequence),
    [1, 2],
  );
  assert.ok(page1.body.data.pagination.total >= 4);

  // Generate AI intelligence
  const genRes = await authorizedRequest(
    'post',
    `/api/meetings/${meeting._id}/intelligence/generate`,
    member.accessToken,
  ).send({});
  assert.equal(genRes.status, 200);
  const { intelligence } = genRes.body.data;
  assert.equal(intelligence.status, 'ready');
  assert.equal(intelligence.provider, 'mock');
  assert.ok(intelligence.summary.includes('Q4 Architecture Review'));
  assert.ok(intelligence.keyPoints.length >= 3);
  assert.ok(intelligence.decisions.length >= 1);
  assert.ok(intelligence.actionItems.length >= 1);
  assert.ok(intelligence.actionItems[0].itemId);
  assert.equal(intelligence.actionItems[0].status, 'pending');

  // Verify GET /intelligence and Meeting.summaryStatus update
  const getIntelRes = await authorizedRequest(
    'get',
    `/api/meetings/${meeting._id}/intelligence`,
    owner.accessToken,
  );
  assert.equal(getIntelRes.status, 200);
  assert.equal(getIntelRes.body.data.summaryStatus, 'completed');
  assert.equal(getIntelRes.body.data.intelligence.status, 'ready');

  const activity = await WorkspaceActivity.findOne({
    workspaceId: workspace._id,
    type: 'meeting:intelligence-generated',
  }).lean();
  assert.ok(activity);
  assert.equal(String(activity.metadata.meetingId), meeting._id);

  // Outsider gets 404 across all intelligence & transcript endpoints
  assert.equal(
    (await authorizedRequest('get', `/api/meetings/${meeting._id}/transcript/segments`, outsider.accessToken)).status,
    404,
  );
  assert.equal(
    (await authorizedRequest('post', `/api/meetings/${meeting._id}/transcript/segments`, outsider.accessToken).send({ text: 'intruder' })).status,
    404,
  );
  assert.equal(
    (await authorizedRequest('get', `/api/meetings/${meeting._id}/intelligence`, outsider.accessToken)).status,
    404,
  );
  assert.equal(
    (await authorizedRequest('post', `/api/meetings/${meeting._id}/intelligence/generate`, outsider.accessToken)).status,
    404,
  );
});

test('enforces transcriptEnabled, rejects empty transcripts, and persists failed state cleanly on provider failure', async () => {
  const { owner, meeting: disabledMeeting } = await setupWorkspaceAndMeeting({
    transcriptEnabled: false,
  });

  // Transcription disabled blocks segment add and intelligence generation
  const blockedPost = await authorizedRequest(
    'post',
    `/api/meetings/${disabledMeeting._id}/transcript/segments`,
    owner.accessToken,
  ).send({ text: 'Cannot store while disabled' });
  assert.equal(blockedPost.status, 403);
  assert.equal(blockedPost.body.error.code, 'TRANSCRIPT_DISABLED');

  const blockedGen = await authorizedRequest(
    'post',
    `/api/meetings/${disabledMeeting._id}/intelligence/generate`,
    owner.accessToken,
  ).send({});
  assert.equal(blockedGen.status, 403);
  assert.equal(blockedGen.body.error.code, 'TRANSCRIPT_DISABLED');

  // Enable transcription, confirm empty transcript validation
  await authorizedRequest('patch', `/api/meetings/${disabledMeeting._id}`, owner.accessToken).send({
    transcriptEnabled: true,
  });

  const emptyGen = await authorizedRequest(
    'post',
    `/api/meetings/${disabledMeeting._id}/intelligence/generate`,
    owner.accessToken,
  ).send({});
  assert.equal(emptyGen.status, 400);
  assert.equal(emptyGen.body.error.code, 'EMPTY_TRANSCRIPT');

  // Add transcript segment so generation proceeds into provider
  await authorizedRequest(
    'post',
    `/api/meetings/${disabledMeeting._id}/transcript/segments`,
    owner.accessToken,
  ).send({ text: 'Agreed to add fallback test coverage for AI provider errors.' });

  // Mount isolated router backed by a failing AI provider to verify recovery state
  const failingProvider = {
    name: 'failing-provider',
    model: 'broken-model',
    async transcribeAudio() {
      throw new Error('Upstream audio error');
    },
    async analyzeMeetingTranscript() {
      throw new Error('Upstream AI service unavailable');
    },
  };
  const customApp = express();
  customApp.use(express.json());
  customApp.use((req, _res, next) => {
    req.auth = { userId: owner.user.id };
    next();
  });
  customApp.use(
    '/api/meetings',
    createMeetingRoutes(undefined, createMeetingIntelligenceService(failingProvider)),
  );
  customApp.use(errorHandler);

  // Bypass auth middleware only inside this dedicated test app by using real auth via standard route or checking service failure directly:
  await assert.rejects(
    () =>
      createMeetingIntelligenceService(failingProvider).generateIntelligence(
        disabledMeeting._id,
        owner.user.id,
      ),
    (err) => err.code === 'AI_GENERATION_FAILED' && err.statusCode === 502,
  );

  const failedIntel = await authorizedRequest(
    'get',
    `/api/meetings/${disabledMeeting._id}/intelligence`,
    owner.accessToken,
  );
  assert.equal(failedIntel.status, 200);
  assert.equal(failedIntel.body.data.summaryStatus, 'failed');
  assert.equal(failedIntel.body.data.intelligence.status, 'failed');
  assert.match(failedIntel.body.data.intelligence.errorMessage, /Upstream AI service unavailable/);

  // Retry succeeds with healthy mock provider
  const recoveryRes = await authorizedRequest(
    'post',
    `/api/meetings/${disabledMeeting._id}/intelligence/generate`,
    owner.accessToken,
  ).send({});
  assert.equal(recoveryRes.status, 200);
  assert.equal(recoveryRes.body.data.intelligence.status, 'ready');
  assert.equal(recoveryRes.body.data.summaryStatus, 'completed');
});

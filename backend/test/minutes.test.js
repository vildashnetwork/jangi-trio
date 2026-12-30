import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';

const secret = 'meeting-minutes-test-secret-012345';

test('minutes default to the currently available Groq text model', () => {
  const env = loadEnv({ MONGODB_URI: 'mongodb://localhost/test', JWT_ACCESS_SECRET: secret });
  assert.equal(env.GROQ_TEXT_MODEL, 'openai/gpt-oss-120b');
});

test('minutes transcription reports when Groq is not configured', async () => {
  const user = { _id: 'member-a', status: 'approved', roles: [], permissions: [] };
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
  }, {
    loadMinutesUser: async (id) => id === user._id ? user : null,
  }).listen(0);
  const token = jwt.sign({ sub: user._id, type: 'access', ver: 0 }, secret, { expiresIn: '15m' });

  try {
    const response = await fetch(`http://localhost:${server.address().port}/api/minutes/transcribe`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'Groq is not configured on the backend' });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('minutes report when Groq cannot access the configured text model', async () => {
  const user = { _id: 'member-a', status: 'approved', roles: [], permissions: [] };
  const textModel = 'llama-3.3-70b-versatile';
  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
    GROQ_API_KEY: 'test-groq-key',
    GROQ_TEXT_MODEL: textModel,
  }, {
    loadMinutesUser: async (id) => id === user._id ? user : null,
    groqFetch: async () => ({ ok: false, status: 404 }),
  }).listen(0);
  const token = jwt.sign({ sub: user._id, type: 'access', ver: 0 }, secret, { expiresIn: '15m' });

  try {
    const response = await fetch(`http://localhost:${server.address().port}/api/minutes/refine`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ text: 'Meeting notes.' }),
    });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {
      error: `Groq text model "${textModel}" was not found or is unavailable to this account`,
    });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('meeting minutes are separate shared records that members can read and edit', async () => {
  const users = new Map([
    ['member-a', { _id: 'member-a', status: 'approved', roles: [], permissions: [] }],
    ['member-b', { _id: 'member-b', status: 'approved', roles: [], permissions: [] }],
    ['admin-a', { _id: 'admin-a', status: 'approved', roles: ['president_admin'], permissions: ['*'] }],
  ]);
  const records = new Map();
  const groqRequests = [];
  let nextId = 1;

  class FakeMeetingMinute {
    constructor(values) {
      Object.assign(this, {
        _id: String(nextId++).padStart(24, '0'),
        createdAt: new Date(),
        updatedAt: new Date(),
        summary: '',
      }, values);
    }

    async save() {
      this.updatedAt = new Date();
      records.set(this._id, this);
      return this;
    }

    static find() {
      return {
        sort: async () => [...records.values()].sort((first, second) => second.updatedAt - first.updatedAt),
      };
    }

    static async findById(id) {
      return records.get(String(id)) || null;
    }
  }

  const server = createApp({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'http://a',
    JWT_ACCESS_SECRET: secret,
    GROQ_API_KEY: 'test-groq-key',
    GROQ_TRANSCRIPTION_MODEL: 'whisper-large-v3-turbo',
    GROQ_TEXT_MODEL: 'openai/gpt-oss-120b',
  }, {
    minutes: FakeMeetingMinute,
    loadMinutesUser: async (id) => users.get(String(id)) || null,
    groqFetch: async (url, options) => {
      groqRequests.push({ url, options });
      if (url.endsWith('/audio/transcriptions')) {
        return { ok: true, json: async () => ({ text: 'The treasurer will call the members tomorrow.' }) };
      }
      const request = JSON.parse(options.body);
      const isSummary = request.messages[0].content.includes('Summarize meeting minutes');
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: isSummary ? 'The treasurer will call members tomorrow.' : '## Action Items\\n- Treasurer: call the members tomorrow.' } }],
        }),
      };
    },
  }).listen(0);
  const baseUrl = `http://localhost:${server.address().port}/api/minutes`;
  const tokenFor = (id) => jwt.sign({ sub: id, type: 'access', ver: 0 }, secret, { expiresIn: '15m' });
  const request = (path, userId, options = {}) => fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${tokenFor(userId)}`,
      ...(options.headers || {}),
    },
  });

  try {
    const savedResponse = await request('', 'member-a', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Monthly meeting', content: 'Agenda and decisions.' }),
    });
    assert.equal(savedResponse.status, 201);
    const saved = await savedResponse.json();

    const secondSavedResponse = await request('', 'member-b', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Quarterly meeting', content: 'Budget review and next steps.' }),
    });
    assert.equal(secondSavedResponse.status, 201);
    const secondSaved = await secondSavedResponse.json();
    assert.notEqual(secondSaved._id, saved._id);

    const sharedList = await request('', 'member-b');
    assert.equal((await sharedList.json()).length, 2);
    assert.equal((await request(`/${saved._id}`, 'member-b')).status, 200);
    assert.equal((await request(`/${saved._id}`, 'admin-a')).status, 200);

    const sharedEdit = await request(`/${saved._id}`, 'member-b', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Monthly Jangi meeting' }),
    });
    assert.equal(sharedEdit.status, 200);
    assert.equal((await sharedEdit.json()).title, 'Monthly Jangi meeting');

    const audio = new FormData();
    audio.append('audio', new Blob(['mock audio data'], { type: 'audio/mp4' }), 'dictation.m4a');
    const transcriptionResponse = await request('/transcribe', 'member-a', { method: 'POST', body: audio });
    assert.equal(transcriptionResponse.status, 200);
    const transcription = await transcriptionResponse.json();
    assert.equal(transcription.transcript, 'The treasurer will call the members tomorrow.');
    assert.match(transcription.refinedText, /Action Items/);
    assert.equal(groqRequests.length, 2);
    assert.equal(groqRequests[0].url, 'https://api.groq.com/openai/v1/audio/transcriptions');
    assert.equal(groqRequests[1].url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(JSON.parse(groqRequests[1].options.body).model, 'openai/gpt-oss-120b');

    const summaryResponse = await request(`/${saved._id}/summary`, 'member-a', { method: 'POST' });
    assert.equal(summaryResponse.status, 200);
    assert.match((await summaryResponse.json()).summary, /treasurer/);
    const groqRequestCount = groqRequests.length;
    const cachedSummary = await request(`/${saved._id}/summary`, 'member-a', { method: 'POST' });
    assert.equal(cachedSummary.status, 200);
    assert.equal(groqRequests.length, groqRequestCount);

    const updateResponse = await request(`/${saved._id}`, 'member-a', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Updated final minutes.' }),
    });
    assert.equal(updateResponse.status, 200);
    assert.equal((await updateResponse.json()).summary, '');
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

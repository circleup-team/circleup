import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ChatServiceUnavailableError } from '../src/grpc/chatClient.js';
import { createGroupAccess } from '../src/security/groupAccess.js';

const CHAT = '11111111-1111-4111-8111-111111111111';
const ASHA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const RAVI = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OUTSIDER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const noGroup = { memberRole: async () => null };

function access({ canWrite = true, fail = null } = {}) {
  return createGroupAccess(noGroup, {
    async directParticipants(conversationId) {
      if (fail) throw fail;
      return conversationId === CHAT ? { userIds: [ASHA, RAVI], canWrite } : { userIds: [], canWrite: false };
    },
  });
}

const status = (expected) => (err) => err.status === expected;

describe('expenses of a direct chat', () => {
  it('are open to its two people only', async () => {
    assert.equal(await access().requireMember(CHAT, { userId: ASHA.toUpperCase() }), 'MEMBER');
    await assert.rejects(access().requireMember(CHAT, { userId: OUTSIDER }), status(403));
    await assert.rejects(access().requireMember(OUTSIDER, { userId: ASHA }), status(403));
    await assert.rejects(createGroupAccess(noGroup).requireMember(CHAT, { userId: ASHA }), status(403));
  });

  it('can only be shared by those two', async () => {
    assert.equal(await access().requireMember(CHAT, { userId: ASHA }, [RAVI, ASHA, RAVI.toUpperCase()]), 'MEMBER');
    await assert.rejects(access().requireMember(CHAT, { userId: ASHA }, [ASHA, OUTSIDER]), status(400));
  });

  it('can still be seen and settled, but not added, once one blocked the other', async () => {
    const blocked = access({ canWrite: false });
    assert.equal(await blocked.requireMember(CHAT, { userId: ASHA }), 'MEMBER');
    await assert.rejects(blocked.requireMember(CHAT, { userId: ASHA }, [ASHA, RAVI]), status(403));
  });

  it('answer 503 when Chat Service is down', async () => {
    const down = access({ fail: new ChatServiceUnavailableError('GetDirectParticipants', new Error('down')) });
    await assert.rejects(down.requireMember(CHAT, { userId: ASHA }), status(503));
  });
});

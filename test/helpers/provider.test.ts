import snapshot from '@snapshot-labs/snapshot.js';
import { expect, it, jest, mock } from 'bun:test';
import { getProvider } from '../../src/helpers/provider';

mock.module('@snapshot-labs/snapshot.js', () => ({
  default: { utils: { getProvider: jest.fn() } }
}));

it('attributes RPC traffic to score-api', () => {
  getProvider('1');

  expect(snapshot.utils.getProvider).toHaveBeenCalledWith('1', {
    broviderUrl: process.env.BROVIDER_URL || 'https://rpc.snapshot.org',
    clientName: 'score-api'
  });
});

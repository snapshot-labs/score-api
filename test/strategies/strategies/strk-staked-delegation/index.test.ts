import { describe, expect, it, mock } from 'bun:test';
import { hash } from 'starknet';

// Records the views the strategy reads and answers none of them (the real
// Multicaller also loads every strategy)
const viewCalls: string[][] = [];
mock.module('../../../../src/strategies/utils', () => ({
  Multicaller: class {
    calls: unknown[] = [];
    call(_path: string[], _address: string, fn: string, params: string[]) {
      this.calls.push(fn);
      viewCalls.push([fn, ...params]);
    }
    async execute() {
      return {};
    }
  }
}));

import { strategy } from '../../../../src/strategies/strategies/strk-staked-delegation';

const MAINNET = '0x534e5f4d41494e';
const DELEGATE_CHANGED = hash.getSelectorFromName('DelegateChanged');
const failingProvider = {
  getBlockNumber: () => Promise.reject(new Error('no call expected')),
  getEvents: () => Promise.reject(new Error('no call expected'))
};

describe('strk-staked-delegation strategy', () => {
  it('rejects networks other than Starknet mainnet', async () => {
    await expect(
      strategy('s', '0x534e5f5345504f4c4941', failingProvider, ['0x1'], {}, 1)
    ).rejects.toThrow('only supports Starknet mainnet');
  });

  it('returns nothing without a call when no address is asked', async () => {
    expect(await strategy('s', MAINNET, failingProvider, [], {}, 1)).toEqual(
      {}
    );
  });

  it('stops when getEvents repeats its continuation token', async () => {
    let pages = 0;
    const provider = {
      getEvents: async () => {
        pages++;
        return { events: [], continuation_token: 'same' };
      }
    };
    await expect(
      strategy('s', MAINNET, provider, ['0x1'], {}, 19_000_000)
    ).rejects.toThrow('repeated its continuation token');
    expect(pages).toBe(2);
  });

  it('reads the last blocks again, which a lagging node may have missed', async () => {
    const block = 19_100_000;
    const delegated = (at: number, delegator: string) => ({
      block_number: at,
      keys: [DELEGATE_CHANGED, delegator]
    });
    // The first answer misses the delegation at block - 10, the second has it
    const answers = [
      [delegated(block - 500, '0xd1')],
      [delegated(block - 10, '0xd2')]
    ];
    const scans: number[] = [];
    const provider = {
      getEvents: async ({ from_block }) => {
        scans.push(from_block.block_number);
        return { events: answers[scans.length - 1] };
      }
    };
    viewCalls.length = 0;
    await strategy('s', MAINNET, provider, ['0x1'], {}, block);
    await strategy('s', MAINNET, provider, ['0x1'], {}, block);

    expect(scans).toEqual([18_777_012, block - 99]);
    const delegators = viewCalls
      .filter(([fn]) => fn === 'get_delegatee')
      .map(([, address]) => BigInt(address));
    expect(delegators).toEqual([0xd1n, 0xd1n, 0xd2n]);
  });
});

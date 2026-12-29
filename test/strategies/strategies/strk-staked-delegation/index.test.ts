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

const delegated = (at: number, delegator: string) => ({
  block_number: at,
  keys: [DELEGATE_CHANGED, delegator]
});
// `fetch` of a node whose newest block accepted on L1 is `block`
const finalAt = (block: number) => async () => ({
  json: async () => ({
    result: { status: 'ACCEPTED_ON_L1', block_number: block }
  })
});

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
    // The first answer misses the delegation at block - 10, the second has it
    const answers = [
      [delegated(block - 500, '0xd1')],
      [delegated(block - 10, '0xd2')]
    ];
    const scans: number[] = [];
    const provider = {
      fetch: finalAt(block),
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

  it('only keeps events of blocks accepted on L1', async () => {
    const block = 19_200_000;
    const final = block - 2_000;
    const scans: number[] = [];
    const provider = {
      fetch: finalAt(final),
      getEvents: async ({ from_block }) => {
        scans.push(from_block.block_number);
        // A delegation after the L1 block, which a reorg could drop
        return { events: [delegated(final + 1, '0xd3')] };
      }
    };
    await strategy('s', MAINNET, provider, ['0x1'], {}, block);
    await strategy('s', MAINNET, provider, ['0x1'], {}, block);

    // The cache is shared with the tests above, so the first scan starts
    // after their blocks
    expect(scans).toHaveLength(2);
    expect(scans[1]).toBe(final + 1);
  });

  it('does not wait for the L1 block', async () => {
    const provider = {
      fetch: () => new Promise(() => {}),
      getEvents: async () => ({ events: [] })
    };
    expect(
      await strategy('s', MAINNET, provider, ['0x1'], {}, 19_250_000)
    ).toEqual({ '0x1': 0 });
  });

  it('keeps no events when the L1 block is unknown', async () => {
    const block = 19_300_000;
    const scans: number[] = [];
    const provider = {
      fetch: () => Promise.reject(new Error('node down')),
      getEvents: async ({ from_block }) => {
        scans.push(from_block.block_number);
        return { events: [] };
      }
    };
    await strategy('s', MAINNET, provider, ['0x1'], {}, block);
    await strategy('s', MAINNET, provider, ['0x1'], {}, block);

    expect(scans).toHaveLength(2);
    expect(scans[1]).toBe(scans[0]);
  });
});

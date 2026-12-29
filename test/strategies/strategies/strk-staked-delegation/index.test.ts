import { afterAll, describe, expect, it, mock, setSystemTime } from 'bun:test';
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

  // The cache and the L1 block are kept between calls: each test uses later
  // blocks than the ones above, and `later` lets the L1 block be read again
  let now = Date.now();
  const later = () => setSystemTime((now += 60_000));
  afterAll(() => setSystemTime());

  // Runs the strategy at `block` against a node that answers `events`, and
  // returns where its scan started and which delegators it looked up
  async function run(
    block: number,
    fetch: () => Promise<unknown>,
    events: unknown[]
  ) {
    const scans: number[] = [];
    viewCalls.length = 0;
    const provider = {
      fetch,
      getEvents: async ({ from_block }) => {
        scans.push(from_block.block_number);
        // Long enough for the L1 block to arrive during the scan
        await Bun.sleep(5);
        return { events };
      }
    };
    await strategy('s', MAINNET, provider, ['0x1'], {}, block);
    const delegators = viewCalls
      .filter(([fn]) => fn === 'get_delegatee')
      .map(([, address]) => BigInt(address));
    return { scans, delegators };
  }

  it('keeps nothing until a block accepted on L1 is known', async () => {
    const block = 19_100_000;
    const down = () => Promise.reject(new Error('node down'));
    const events = [delegated(block - 500, '0xd1')];
    for (let call = 0; call < 2; call++) {
      later();
      expect(await run(block, down, events)).toEqual({
        scans: [18_777_012],
        delegators: [0xd1n]
      });
    }
  });

  it('reads blocks not accepted on L1 again, as a reorg can change them', async () => {
    const block = 19_200_000;
    const final = block - 2_000;
    later();
    await run(block, finalAt(final), []);

    // Kept: the delegation at the L1 block. Not kept: the one after it
    expect(
      await run(block, finalAt(final), [
        delegated(final, '0xd1'),
        delegated(final + 1, '0xd2')
      ])
    ).toEqual({ scans: [18_777_012], delegators: [0xd1n, 0xd2n] });
    expect(
      await run(block, finalAt(final), [delegated(final + 2, '0xd3')])
    ).toEqual({ scans: [final + 1], delegators: [0xd1n, 0xd3n] });
  });

  it('does not keep events read before their block was accepted on L1', async () => {
    const block = 19_300_000;
    const before = 19_200_000 - 2_000;
    later();
    // The newer L1 block arrives while the events are read, from a fork that
    // was dropped since
    await run(block, finalAt(block), [delegated(before + 5, '0xdead')]);
    expect(
      await run(block, finalAt(block), [delegated(before + 5, '0xd4')])
    ).toEqual({ scans: [before + 1], delegators: [0xd1n, 0xd4n] });
  });

  it('scans nothing for a past block it has read', async () => {
    const down = () => Promise.reject(new Error('node down'));
    expect(await run(19_300_000, down, [])).toEqual({
      scans: [],
      delegators: [0xd1n, 0xd4n]
    });
  });

  it('does not wait for the L1 block, and asks for it once a minute', async () => {
    let reads = 0;
    const hanging = () => {
      reads++;
      return new Promise(() => {});
    };
    later();
    await run(19_400_000, hanging, []);
    await run(19_400_000, hanging, []);
    expect(reads).toBe(1);
    later();
    await run(19_400_000, hanging, []);
    expect(reads).toBe(2);
  });
});

import { describe, expect, it } from 'bun:test';
import {
  ChainState,
  getVotingPower
} from '../../../../src/strategies/strategies/strk-staked-delegation/votingPower';

// Validators
const A = '0xa';
const B = '0xb'; // vote receiver R
const C = '0xc'; // declined default delegations
const D = '0xd'; // no pool
const R = '0x1'; // vote receiver of B
// Pools
const POOL_A = '0xa0';
const POOL_B = '0xb0';
const POOL_C = '0xc0';
// Pool members
const M1 = '0x11'; // delegated to Y, in pools A and B
const M2 = '0x12'; // delegated to self, in pools A and C
const M3 = '0x13'; // default, in pool B
const M4 = '0x14'; // default, in declined pool C
const M5 = '0x15'; // delegated to A, in declined pool C
const M6 = '0x16'; // default, in pool A
const Y = '0x2'; // delegatee of M1 and A, not a staker
const NOBODY = '0x3';

const poolStakes = {
  [POOL_A]: { [M1]: 50n, [M2]: 30n, [M6]: 20n },
  // A is also a member of B's pool
  [POOL_B]: { [M1]: 10n, [M3]: 40n, [A]: 20n },
  [POOL_C]: { [M2]: 5n, [M4]: 7n, [M5]: 9n }
};

const sum = (stakes: Record<string, bigint>) =>
  Object.values(stakes).reduce((total, stake) => total + stake, 0n);

const stakers: ChainState['stakers'] = {
  [A]: {
    amountOwn: 100n,
    pool: { address: POOL_A, amount: sum(poolStakes[POOL_A]) }
  },
  [B]: {
    amountOwn: 200n,
    pool: { address: POOL_B, amount: sum(poolStakes[POOL_B]) }
  },
  [C]: {
    amountOwn: 300n,
    pool: { address: POOL_C, amount: sum(poolStakes[POOL_C]) }
  },
  [D]: { amountOwn: 400n }
};

const state: ChainState = {
  stakers,
  delegatees: { [M1]: Y, [M2]: M2, [M5]: A, [A]: Y },
  receivers: { [B]: R },
  declined: new Set([C]),
  poolStakes
};

const emptyRegistry: ChainState = {
  stakers,
  delegatees: {},
  receivers: {},
  declined: new Set(),
  poolStakes
};

const everyone = [A, B, C, D, R, M1, M2, M3, M4, M5, M6, Y, NOBODY];

const vpOf = (chainState: ChainState, voters = everyone) =>
  Object.fromEntries(getVotingPower(chainState, voters));

describe('strk-staked-delegation voting power', () => {
  it('gives an explicit delegatee the delegator stake in every pool', () => {
    // M1: 50 in pool A + 10 in pool B, A: 20 in pool B
    expect(vpOf(state)[Y]).toBe(80n);
    expect(vpOf(state)[M1]).toBe(0n);
  });

  it('lets a member delegate to itself', () => {
    // 30 in pool A + 5 in the declined pool C
    expect(vpOf(state)[M2]).toBe(35n);
  });

  it('keeps the own stake of a declined validator and returns its pool to its members', () => {
    const vp = vpOf(state);
    expect(vp[C]).toBe(300n);
    expect(vp[M4]).toBe(7n);
  });

  it('sends own and pool stake to a custom vote receiver', () => {
    const vp = vpOf(state);
    // own 200 + pool B 70 minus the explicit stake of M1 (10) and A (20)
    expect(vp[R]).toBe(240n);
    expect(vp[B]).toBe(0n);
    expect(vp[M3]).toBe(0n);
  });

  it('sends the own stake of a validator to itself even when it delegated explicitly', () => {
    // own 100 + pool A 20 (M6, the rest is explicit) + M5 from pool C.
    // Its own stake in pool B went to Y.
    expect(vpOf(state)[A]).toBe(129n);
  });

  it('follows the explicit delegatee of a member of a declined pool', () => {
    const vp = vpOf(state);
    expect(vp[M5]).toBe(0n);
    // Without its delegation, M5 keeps its stake in the declined pool
    const delegatees = Object.fromEntries(
      Object.entries(state.delegatees).filter(([member]) => member !== M5)
    );
    const withoutM5 = vpOf({ ...state, delegatees });
    expect(withoutM5[M5]).toBe(9n);
    expect(withoutM5[A]).toBe(vp[A] - 9n);
  });

  it('gives every pool to its validator with an empty registry', () => {
    expect(vpOf(emptyRegistry)).toEqual({
      [A]: 200n,
      [B]: 270n,
      [C]: 321n,
      [D]: 400n,
      [R]: 0n,
      [M1]: 0n,
      [M2]: 0n,
      [M3]: 0n,
      [M4]: 0n,
      [M5]: 0n,
      [M6]: 0n,
      [Y]: 0n,
      [NOBODY]: 0n
    });
  });

  it('counts all stake exactly once', () => {
    const total = Object.values(stakers).reduce(
      (all, { amountOwn, pool }) => all + amountOwn + (pool?.amount ?? 0n),
      0n
    );
    expect(total).toBe(1191n);
    for (const chainState of [state, emptyRegistry]) {
      expect(sum(vpOf(chainState))).toBe(total);
    }
  });

  it('does not depend on the other voters', () => {
    const all = vpOf(state);
    for (const voter of everyone) {
      expect(vpOf(state, [voter])[voter]).toBe(all[voter]);
    }
  });
});

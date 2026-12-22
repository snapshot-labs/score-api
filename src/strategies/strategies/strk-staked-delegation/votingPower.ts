// Voting power of staked STRK with the rules of the Staked STRK Vote
// Delegation SNIP, from chain state already read at the snapshot block.
// Addresses are padded lowercase felts (see `toKey` in index.ts).

export interface Staker {
  amountOwn: bigint;
  // STRK delegation pool of the staker, with the sum of its members' stake
  pool?: { address: string; amount: bigint };
}

export interface ChainState {
  // Stakers that exist at the block. Their STRK pools are the eligible pools.
  stakers: Record<string, Staker>;
  // Registry: delegator => explicit delegatee (unset entries are left out)
  delegatees: Record<string, string>;
  // Registry: staker => vote receiver, only when it is not the staker itself
  receivers: Record<string, string>;
  // Registry: stakers that declined default delegations
  declined: Set<string>;
  // pool => member => stake, for the (pool, member) pairs the rules need
  poolStakes: Record<string, Record<string, bigint>>;
}

export function getVotingPower(
  { stakers, delegatees, receivers, declined, poolStakes }: ChainState,
  voters: string[]
): Map<string, bigint> {
  const vp = new Map(voters.map(voter => [voter, 0n]));
  const add = (voter: string, amount: bigint) => {
    const current = vp.get(voter);
    if (current !== undefined) vp.set(voter, current + amount);
  };
  const stakeIn = (pool: string, member: string) =>
    poolStakes[pool]?.[member] ?? 0n;
  const pools = Object.values(stakers).flatMap(({ pool }) =>
    pool ? [pool.address] : []
  );

  for (const [staker, { amountOwn, pool }] of Object.entries(stakers)) {
    const receiver = receivers[staker] ?? staker;
    if (!vp.has(receiver)) continue;
    // 1. A validator's own stake goes to its vote receiver, always
    add(receiver, amountOwn);
    // 2. Its pool goes to its vote receiver too, unless it declined default
    // delegations, minus the stake of members with an explicit delegatee
    if (pool && !declined.has(staker)) {
      let explicit = 0n;
      for (const delegator in delegatees) {
        explicit += stakeIn(pool.address, delegator);
      }
      add(receiver, pool.amount - explicit);
    }
  }

  // 3. An explicit delegatee (maybe the member itself) gets the member's stake
  // in every eligible pool, whatever the validator chose
  for (const [delegator, delegatee] of Object.entries(delegatees)) {
    if (!vp.has(delegatee)) continue;
    for (const pool of pools) add(delegatee, stakeIn(pool, delegator));
  }

  // 4. Without an explicit delegatee, a member of a pool whose validator
  // declined default delegations keeps that stake
  for (const voter of vp.keys()) {
    if (voter in delegatees) continue;
    for (const staker of declined) {
      const pool = stakers[staker]?.pool;
      if (pool) add(voter, stakeIn(pool.address, voter));
    }
  }

  return vp;
}

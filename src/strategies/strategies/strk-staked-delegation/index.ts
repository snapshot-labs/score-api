import { CallData, hash, RpcProvider } from 'starknet';
import abi from './abi';
import { POOLS_CHECKPOINT, STRK_POOLS } from './pools';
import { ChainState, getVotingPower, Staker } from './votingPower';
import { Multicaller } from '../../utils';

export const supportedProtocols = ['starknet'];

const STARKNET_MAINNET = '0x534e5f4d41494e';
const STAKING =
  '0x00ca1702e64c81d9a07b86bd2c540188d92a2c73cf5cc0e508d949015e7e84a7';
const REGISTRY =
  '0x07f82fa2624849d26e8a0a7a4eccaf70d611010aaa3dc76d434f5e55de5c2566';
const REGISTRY_DEPLOY_BLOCK = 18777012;
const STRK =
  '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d';

const DELEGATE_CHANGED = hash.getSelectorFromName('DelegateChanged');
const NEW_DELEGATION_POOL = hash.getSelectorFromName('NewDelegationPool');

const callData = new CallData(abi);

const toKey = (address: string | bigint) =>
  `0x${BigInt(address).toString(16).padStart(64, '0')}`;

interface Option<T> {
  isSome(): boolean;
  unwrap(): T;
}

interface Decoded {
  get_staker_info_v1: Option<{
    amount_own: bigint;
    pool_info: Option<{ pool_contract: bigint; amount: bigint }>;
  }>;
  get_pool_member_info_v1: Option<{ amount: bigint }>;
  get_validator_config: {
    vote_receiver: bigint;
    accepts_default_delegations: boolean;
  };
}

// The multicaller unwraps one-felt results, so put them back in an array
const decode = <F extends keyof Decoded>(fn: F, result: string | string[]) =>
  callData.parse(fn, [result].flat()) as unknown as Decoded[F];

interface Event {
  block_number: number;
  keys: string[];
}

// Events already read, per network and filter, so later calls only scan the
// new blocks. Only blocks accepted on L1 before the scan are kept: newer ones
// can still be reorganized, and a node a few blocks behind answers without
// their events instead of failing.
const eventCache: Record<string, { toBlock: number; events: Event[] }> = {};

// Newest block known to be accepted on L1 (-1: none, so nothing is kept). It
// is read in the background at most once a minute: it only matters to later
// calls, so scores don't wait for it.
const FINAL_BLOCK_TTL = 60_000;
let finalBlock = -1;
let finalBlockReadAt = 0;

async function refreshFinalBlock(provider: Pick<RpcProvider, 'fetch'>) {
  if (Date.now() - finalBlockReadAt < FINAL_BLOCK_TTL) return;
  finalBlockReadAt = Date.now();
  try {
    // starknet.js 6 has no `l1_accepted` tag, hence the raw request
    const res = await provider.fetch('starknet_getBlockWithTxHashes', {
      block_id: 'l1_accepted'
    });
    const { result } = await res.json();
    if (
      result?.status === 'ACCEPTED_ON_L1' &&
      Number.isInteger(result.block_number)
    ) {
      finalBlock = Math.max(finalBlock, result.block_number);
    }
  } catch {
    // Keep the last known one, which stays final
  }
}

async function getEvents(
  network: string,
  provider: Pick<RpcProvider, 'getEvents'>,
  address: string,
  keys: string[][],
  fromBlock: number,
  toBlock: number
): Promise<Event[]> {
  const cacheKey = `${network}:${address}:${keys}`;
  const cached = eventCache[cacheKey] ?? { toBlock: fromBlock - 1, events: [] };
  if (cached.toBlock >= toBlock) {
    return cached.events.filter(event => event.block_number <= toBlock);
  }

  const settled = Math.min(toBlock, finalBlock);
  const events = [...cached.events];
  let continuation_token: string | undefined;
  do {
    const page = await provider.getEvents({
      address,
      keys,
      from_block: { block_number: cached.toBlock + 1 },
      to_block: { block_number: toBlock },
      chunk_size: 1000,
      continuation_token
    });
    events.push(...(page.events as Event[]));
    if (
      page.continuation_token &&
      page.continuation_token === continuation_token
    ) {
      throw new Error('getEvents repeated its continuation token');
    }
    continuation_token = page.continuation_token;
  } while (continuation_token);

  // Another call may have scanned further meanwhile
  if (settled > (eventCache[cacheKey] ?? cached).toBlock) {
    eventCache[cacheKey] = {
      toBlock: settled,
      events: events.filter(event => event.block_number <= settled)
    };
  }
  return events;
}

export async function strategy(
  space: string,
  network: string,
  provider,
  addresses: string[],
  options: { symbol?: string },
  snapshot: 'latest' | number
): Promise<Record<string, number>> {
  // The contracts and the pool list are mainnet ones
  if (network !== STARKNET_MAINNET) {
    throw new Error('strk-staked-delegation only supports Starknet mainnet');
  }
  if (addresses.length === 0) return {};
  const block =
    typeof snapshot === 'number' ? snapshot : await provider.getBlockNumber();
  const voters = addresses.map(toKey);
  void refreshFinalBlock(provider);

  // Who has used the registry (none before it was deployed) and every staker
  // with a STRK pool created by the block
  const [registryEvents, newPoolEvents] = await Promise.all([
    block >= REGISTRY_DEPLOY_BLOCK
      ? getEvents(network, provider, REGISTRY, [], REGISTRY_DEPLOY_BLOCK, block)
      : [],
    block > POOLS_CHECKPOINT
      ? getEvents(
          network,
          provider,
          STAKING,
          [[NEW_DELEGATION_POOL], [], [], [STRK]],
          POOLS_CHECKPOINT + 1,
          block
        )
      : []
  ]);
  const delegators = new Set<string>();
  const configuredStakers = new Set<string>();
  for (const { keys } of registryEvents) {
    const set =
      BigInt(keys[0]) === BigInt(DELEGATE_CHANGED)
        ? delegators
        : configuredStakers;
    set.add(toKey(keys[1]));
  }
  const poolStakers = [
    ...STRK_POOLS.filter(([, , createdAt]) => createdAt <= block).map(
      ([staker]) => staker
    ),
    ...newPoolEvents.map(({ keys }) => toKey(keys[1]))
  ];

  // Registry entries and staker info at the block, in one multicall: none of
  // these calls can revert. Batches stay small because pool member views
  // compute rewards, and 400 of them in one call run out of steps on the node.
  const callOptions = { blockTag: block, limit: 100 };
  const multi = new Multicaller(network, provider, [], callOptions);
  for (const delegator of delegators) {
    multi.call(['delegatee', delegator], REGISTRY, 'get_delegatee', [
      delegator
    ]);
  }
  for (const staker of configuredStakers) {
    multi.call(['config', staker], REGISTRY, 'get_validator_config', [staker]);
  }
  for (const staker of new Set([
    ...voters,
    ...configuredStakers,
    ...poolStakers
  ])) {
    multi.call(['staker', staker], STAKING, 'get_staker_info_v1', [staker]);
  }
  const result = await multi.execute();

  const state: ChainState = {
    stakers: {},
    delegatees: {},
    receivers: {},
    declined: new Set(),
    poolStakes: {}
  };
  for (const [delegator, delegatee] of Object.entries(result.delegatee ?? {})) {
    if (BigInt(delegatee as string) !== 0n) {
      state.delegatees[delegator] = toKey(delegatee as string);
    }
  }
  for (const [staker, raw] of Object.entries(result.config ?? {})) {
    const config = decode('get_validator_config', raw as string[]);
    const receiver = toKey(config.vote_receiver);
    if (receiver !== staker) state.receivers[staker] = receiver;
    if (!config.accepts_default_delegations) state.declined.add(staker);
  }
  // Eligibility of a pool (open question for the Starknet Foundation): its
  // staker exists at the block, exiting or not, and it is the staker's STRK
  // pool there. BTC pools never show up in `pool_info`.
  for (const [address, raw] of Object.entries(result.staker ?? {})) {
    const info = decode('get_staker_info_v1', raw as string[]);
    if (!info.isSome()) continue;
    const { amount_own, pool_info } = info.unwrap();
    const staker: Staker = { amountOwn: amount_own };
    if (pool_info.isSome()) {
      const { pool_contract, amount } = pool_info.unwrap();
      staker.pool = { address: toKey(pool_contract), amount };
    }
    state.stakers[address] = staker;
  }

  // Pool stake that the rules in votingPower.ts need for these voters
  const memberCalls = new Multicaller(network, provider, [], callOptions);
  const asked = new Set<string>();
  const askStake = (pool: string, member: string) => {
    if (asked.has(`${pool}:${member}`)) return;
    asked.add(`${pool}:${member}`);
    memberCalls.call(['stake', pool, member], pool, 'get_pool_member_info_v1', [
      member
    ]);
  };
  const isVoter = new Set(voters);
  for (const [address, { pool }] of Object.entries(state.stakers)) {
    // Members of an empty pool have no stake in it
    if (!pool || pool.amount === 0n) continue;
    const receiver = state.receivers[address] ?? address;
    // 2. Explicit delegators in a pool that goes to a voter by default
    if (isVoter.has(receiver) && !state.declined.has(address)) {
      for (const delegator in state.delegatees) {
        askStake(pool.address, delegator);
      }
    }
    // 3. Delegators of a voter, in every eligible pool
    for (const [delegator, delegatee] of Object.entries(state.delegatees)) {
      if (isVoter.has(delegatee)) askStake(pool.address, delegator);
    }
    // 4. Voters without an explicit delegatee, in declined pools
    if (state.declined.has(address)) {
      for (const voter of isVoter) {
        if (!(voter in state.delegatees)) askStake(pool.address, voter);
      }
    }
  }
  const stakes = memberCalls.calls.length ? await memberCalls.execute() : {};
  for (const [pool, members] of Object.entries(stakes.stake ?? {})) {
    state.poolStakes[pool] = {};
    for (const [member, raw] of Object.entries(
      members as Record<string, string[]>
    )) {
      const info = decode('get_pool_member_info_v1', raw);
      state.poolStakes[pool][member] = info.isSome()
        ? info.unwrap().amount
        : 0n;
    }
  }

  const vp = getVotingPower(state, voters);
  // Keyed by the given addresses, padded or not, like score-api expects
  return Object.fromEntries(
    addresses.map((address, i) => [
      address,
      Number((vp.get(voters[i]) ?? 0n) / 10n ** 12n) / 1e6
    ])
  );
}

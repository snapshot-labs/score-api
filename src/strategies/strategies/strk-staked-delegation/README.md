# strk-staked-delegation

Voting power from staked STRK on Starknet with validator vote delegation, as set by SNIP-45, "Staked STRK Vote Delegation to Validators" (passed on 8 December 2026). By default a validator votes with the stake of its delegation pool. Any pool member can take back their vote or give it to any address through the [Staked Vote Delegation Registry](https://github.com/starknet-innovation/staked-strk-vote-delegation).

All contract state is read at the snapshot block:

- Staking contract: `0x00ca1702e64c81d9a07b86bd2c540188d92a2c73cf5cc0e508d949015e7e84a7`
- Registry: `0x07f82fa2624849d26e8a0a7a4eccaf70d611010aaa3dc76d434f5e55de5c2566`, deployed at block 18777012. Before that block nobody has a registry entry, so every pool goes to its validator. Registry changes count from their own block: the 7-day notice of the SNIP is not applied.

## Rules

For a member `M` of the STRK pool of validator `V`, the stake goes to:

1. `M`'s explicit delegatee, if set (it can be `M` itself), whatever `V` chose;
2. otherwise `M`, if `V` declined default delegations;
3. otherwise `V`'s vote receiver (`V` itself if none is set).

A validator's own stake always goes to its vote receiver, whatever it set with `delegate` or `set_accepts_default_delegations`. BTC pools are not counted.

These match `resolve_pool_member(M, V)` and `resolve_validator(V)` of the registry.

## How it is computed

The strategy does not list all pool members. For each voter `X`:

1. Own stake of every validator whose vote receiver is `X`.
2. The pool of each of these validators that accepts default delegations, minus the stake that members with an explicit delegatee hold in it.
3. The stake of every member whose explicit delegatee is `X`, in every eligible pool.
4. If `X` has no explicit delegatee, its stake in the pools of validators that declined default delegations.

Registry entries are found from the registry events and then read at the block. STRK pools come from a list of `NewDelegationPool` events up to block 19900985 (`pools.ts`) plus the events after it. Events already read are kept in memory, only up to the newest block accepted on L1 (newer blocks can still be reorganized) and never the last 100 blocks, so later calls only scan new blocks.

## Pool eligibility

A pool counts when its validator exists in the staking contract at the block (also while it is exiting) and it is the validator's STRK pool there. The SNIP asks for "the same eligibility rules as the current Stakers whitelist", which is not public, so this rule is an assumption to confirm with the Starknet Foundation. It is applied in one place, where `get_staker_info_v1` is decoded in `index.ts`.

## Parameters

```json
{
  "symbol": "STRK"
}
```

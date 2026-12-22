// The views this strategy decodes, copied from the class ABIs of the staking
// contract, a delegation pool and the vote delegation registry. The `_v1`
// views keep their output layout across staking upgrades.
const ADDRESS = 'core::starknet::contract_address::ContractAddress';
const U128 = 'core::integer::u128';

const option = (type: string) => ({
  type: 'enum',
  name: `core::option::Option::<${type}>`,
  variants: [
    { name: 'Some', type },
    { name: 'None', type: '()' }
  ]
});

const view = (name: string, output: string) => ({
  type: 'function',
  name,
  inputs: [{ name: 'address', type: ADDRESS }],
  outputs: [{ type: output }],
  state_mutability: 'view'
});

export default [
  {
    type: 'struct',
    name: 'Timestamp',
    members: [{ name: 'seconds', type: 'core::integer::u64' }]
  },
  option('Timestamp'),
  {
    type: 'struct',
    name: 'StakerPoolInfoV1',
    members: [
      { name: 'pool_contract', type: ADDRESS },
      { name: 'amount', type: U128 },
      { name: 'commission', type: 'core::integer::u16' }
    ]
  },
  option('StakerPoolInfoV1'),
  {
    type: 'struct',
    name: 'StakerInfoV1',
    members: [
      { name: 'reward_address', type: ADDRESS },
      { name: 'operational_address', type: ADDRESS },
      { name: 'unstake_time', type: 'core::option::Option::<Timestamp>' },
      { name: 'amount_own', type: U128 },
      { name: 'unclaimed_rewards_own', type: U128 },
      { name: 'pool_info', type: 'core::option::Option::<StakerPoolInfoV1>' }
    ]
  },
  option('StakerInfoV1'),
  {
    type: 'struct',
    name: 'PoolMemberInfoV1',
    members: [
      { name: 'reward_address', type: ADDRESS },
      { name: 'amount', type: U128 },
      { name: 'unclaimed_rewards', type: U128 },
      { name: 'commission', type: 'core::integer::u16' },
      { name: 'unpool_amount', type: U128 },
      { name: 'unpool_time', type: 'core::option::Option::<Timestamp>' }
    ]
  },
  option('PoolMemberInfoV1'),
  {
    type: 'enum',
    name: 'core::bool',
    variants: [
      { name: 'False', type: '()' },
      { name: 'True', type: '()' }
    ]
  },
  {
    type: 'struct',
    name: 'ValidatorConfig',
    members: [
      { name: 'vote_receiver', type: ADDRESS },
      { name: 'accepts_default_delegations', type: 'core::bool' }
    ]
  },
  view('get_staker_info_v1', 'core::option::Option::<StakerInfoV1>'),
  view('get_pool_member_info_v1', 'core::option::Option::<PoolMemberInfoV1>'),
  view('get_validator_config', 'ValidatorConfig')
];

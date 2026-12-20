import { defineConfig } from '@stage-labs/config';

export default defineConfig({
  root: {
    type: 'library',
    knip: {
      // Strategies and validations are loaded with readdirSync + require
      entry: [
        'src/strategies/{strategies,validations}/*/index.ts',
        'test/**/*.{ts,js}'
      ]
    }
  },
  // Found by knip when it was added, kept for a separate review
  knip: {
    ignoreDependencies: [
      '@ethersproject/hash',
      '@ethersproject/strings',
      '@ethersproject/wallet',
      '@spruceid/didkit-wasm-node',
      'starknet',
      'ts-node',
      'tulons'
    ],
    ignoreFiles: [
      'src/strategies/strategies/hats-protocol-single-vote-per-org/utils.ts'
    ],
    ignoreIssues: {
      'src/strategies/constants.ts': ['exports'],
      'src/strategies/strategies/delegatexyz-erc721-balance-of/types.ts': [
        'enumMembers'
      ]
    }
  }
});

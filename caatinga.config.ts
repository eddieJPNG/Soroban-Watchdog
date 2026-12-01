import { defineConfig } from 'caatinga';

export default defineConfig({
  project: 'soroban-watchdog',
  network: 'testnet',
  contracts: {
    watchdog_target: {
      path: './contracts/target',
      name: 'watchdog_target',
    },
  },
  rpcUrl: process.env.SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org',
});

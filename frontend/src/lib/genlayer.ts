import { createClient } from "genlayer-js";
import { localnet, studionet, testnetBradbury } from "genlayer-js/chains";

export const CHAINS = {
  studionet,
  testnetBradbury,
  localnet,
} as const;

export type ChainName = keyof typeof CHAINS;

export const CHAIN_LABELS: Record<ChainName, string> = {
  studionet: "Studio",
  testnetBradbury: "Bradbury",
  localnet: "Localnet",
};

export function chainNameFromEnv(value: string | undefined): ChainName {
  if (value && value in CHAINS) return value as ChainName;
  return "studionet";
}

export function makeReadClient(chainName: ChainName) {
  return createClient({ chain: CHAINS[chainName] });
}

export function makeWalletClient(chainName: ChainName, account: string) {
  const provider = window.ethereum;
  if (!provider) throw new Error("No EIP-1193 wallet detected.");
  return createClient({ chain: CHAINS[chainName], account: account as `0x${string}`, provider });
}

export async function connectWallet(chainName: ChainName): Promise<string> {
  const provider = window.ethereum;
  if (!provider) {
    throw new Error("No wallet found. Install MetaMask, Rabby, or another EIP-1193 wallet.");
  }
  const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  if (!accounts || accounts.length === 0) throw new Error("Wallet returned no account.");
  const chain = CHAINS[chainName];
  const chainId = "0x" + chain.id.toString(16);
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId }],
    });
  } catch (error) {
    const code = (error as { code?: number }).code;
    if (code === 4902 || code === -32603) {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId,
            chainName: chain.name,
            nativeCurrency: chain.nativeCurrency,
            rpcUrls: [...chain.rpcUrls.default.http],
            blockExplorerUrls: chain.blockExplorers ? [chain.blockExplorers.default.url] : [],
          },
        ],
      });
    } else {
      throw error;
    }
  }
  return accounts[0];
}

type ReadArgs = {
  address: string;
  functionName: string;
  args?: unknown[];
};

export async function readContract<T>(
  client: ReturnType<typeof createClient>,
  { address, functionName, args = [] }: ReadArgs,
): Promise<T> {
  return (await client.readContract({
    address: address as `0x${string}`,
    functionName,
    args: args as never[],
  })) as T;
}

type WriteArgs = ReadArgs & {
  value?: bigint;
};

// Value transfers emit an external message. Studio's write simulation refuses
// to estimate those calls ("sim_call: execution failed"), even though the same
// call succeeds once a valid envelope and gas limit are supplied. Use a plain
// fee estimate plus an explicit gas limit for these two methods only.
const TRANSFER_METHODS = new Set(["withdraw", "withdraw_treasury"]);

export async function writeAndFinalize(
  client: ReturnType<typeof createClient>,
  { address, functionName, args = [], value = 0n }: WriteArgs,
  onPhase?: (phase: string) => void,
) {
  const base = {
    address: address as `0x${string}`,
    functionName,
    args: args as never[],
    value,
  };
  onPhase?.("Estimating network fees");
  let fees;
  if (TRANSFER_METHODS.has(functionName)) {
    const estimate = await client.estimateTransactionFees({
      leaderTimeunitsAllocation: 100n,
      validatorTimeunitsAllocation: 200n,
      rotations: [0n],
    });
    fees = { distribution: estimate.distribution, feeValue: estimate.feeValue };
  } else {
    fees = await client.estimateTransactionFeesForWrite(base as never);
  }
  onPhase?.("Confirm in your wallet");
  const hash = (await client.writeContract({
    ...base,
    fees,
    ...(TRANSFER_METHODS.has(functionName) ? { gas: 10_000_000n } : {}),
  } as never)) as `0x${string}`;
  onPhase?.("Waiting for validator consensus");
  const receipt = await client.waitForFinalization({
    hash: hash as never,
    interval: 3000,
    retries: 160,
  });
  assertExecutionSucceeded(receipt, hash);
  return { hash, receipt, fees };
}

/**
 * A finalized transaction is not automatically a successful one: GenVM can
 * finish consensus with an error or a nondeterministic disagreement. Refuse to
 * report success unless the receipt says the call actually returned a value.
 */
function assertExecutionSucceeded(receipt: { txExecutionResultName?: string; txExecutionResult?: number; statusName?: string }, hash: string) {
  if (receipt.statusName && receipt.statusName !== "FINALIZED") {
    throw new Error(`Transaction ${hash} is ${receipt.statusName}, not finalized. No state change was recorded.`);
  }
  if (receipt.txExecutionResultName && receipt.txExecutionResultName !== "FINISHED_WITH_RETURN") {
    throw new Error(
      `Transaction ${hash} finalized without success (${receipt.txExecutionResultName}). No state change was recorded.`,
    );
  }
  if (typeof receipt.txExecutionResult === "number" && receipt.txExecutionResult !== 1) {
    throw new Error(
      `Transaction ${hash} finalized without success (code ${receipt.txExecutionResult}). No state change was recorded.`,
    );
  }
}

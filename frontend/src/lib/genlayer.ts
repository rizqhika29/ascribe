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

export type WalletOption = {
  id: string;
  name: string;
  icon?: string;
  provider: Eip1193Provider;
};

const announcedWallets = new Map<string, WalletOption>();
let discoveryBound = false;

type Eip6963Detail = {
  info?: { uuid?: string; name?: string; icon?: string; rdns?: string };
  provider?: Eip1193Provider;
};

function bindWalletDiscovery() {
  if (discoveryBound || typeof window === "undefined") return;
  discoveryBound = true;
  window.addEventListener("eip6963:announceProvider", (event) => {
    const detail = (event as CustomEvent<Eip6963Detail>).detail;
    if (!detail?.provider) return;
    const id = detail.info?.rdns || detail.info?.uuid || detail.info?.name || "browser-wallet";
    announcedWallets.set(id, {
      id,
      name: detail.info?.name || "Browser wallet",
      icon: detail.info?.icon,
      provider: detail.provider,
    });
  });
}

function legacyWalletName(provider: Eip1193Provider): string {
  if (provider.isBraveWallet) return "Brave Wallet";
  if (provider.isMetaMask) return "MetaMask";
  if (provider.isRabby) return "Rabby";
  if (provider.isCoinbaseWallet) return "Coinbase Wallet";
  if (provider.isPhantom) return "Phantom";
  return "Browser wallet";
}

export async function discoverWallets(waitMs = 120): Promise<WalletOption[]> {
  if (typeof window === "undefined") return [];
  bindWalletDiscovery();
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((resolve) => window.setTimeout(resolve, waitMs));

  const options: WalletOption[] = [];
  const seen = new Set<Eip1193Provider>();
  for (const wallet of announcedWallets.values()) {
    if (seen.has(wallet.provider)) continue;
    seen.add(wallet.provider);
    options.push(wallet);
  }

  const injected = window.ethereum;
  if (injected) {
    const providers = Array.isArray(injected.providers) && injected.providers.length > 0
      ? injected.providers
      : [injected];
    providers.forEach((provider, index) => {
      if (seen.has(provider)) return;
      seen.add(provider);
      options.push({
        id: "injected-" + index,
        name: legacyWalletName(provider),
        provider,
      });
    });
  }
  return options;
}

export function walletErrorMessage(error: unknown): string {
  const record = error && typeof error === "object" ? (error as Record<string, unknown>) : {};
  const code = typeof record.code === "number" ? record.code : undefined;
  const message = error instanceof Error ? error.message : String(record.message ?? error ?? "");
  if (code === 4001 || /reject|denied|4001/i.test(message)) {
    if (/at least one account/i.test(message)) {
      return "Wallet is locked or has no active account. Open the wallet extension, unlock it, and add or select an account first.";
    }
    return "Request rejected in the wallet.";
  }
  if (code === -32002 || /already pending/i.test(message)) {
    return "A wallet request is already pending. Open the wallet, finish it, then try again.";
  }
  if (/No wallet|No EIP-1193/i.test(message)) return message;
  return message || "Could not connect to the wallet.";
}

export function makeWalletClient(chainName: ChainName, account: string, selected?: Eip1193Provider) {
  const provider = selected ?? window.ethereum;
  if (!provider) throw new Error("No EIP-1193 wallet detected.");
  return createClient({ chain: CHAINS[chainName], account: account as `0x${string}`, provider });
}

export async function connectWallet(
  chainName: ChainName,
  selected?: Eip1193Provider,
): Promise<{ account: string; provider: Eip1193Provider }> {
  let provider = selected;
  if (!provider) {
    const wallets = await discoverWallets();
    provider = wallets[0]?.provider ?? window.ethereum;
  }
  if (!provider) {
    throw new Error("No wallet found. Install MetaMask, Rabby, or another EIP-1193 wallet.");
  }

  let accounts: unknown;
  try {
    accounts = await provider.request({ method: "eth_requestAccounts" });
  } catch (error) {
    throw new Error(walletErrorMessage(error));
  }
  if (!Array.isArray(accounts) || accounts.length === 0) {
    throw new Error("Wallet returned no account. Open the wallet, unlock it, and select an account.");
  }
  const account = accounts[0];
  if (typeof account !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(account)) {
    throw new Error("Wallet returned an invalid account address.");
  }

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
      throw new Error(walletErrorMessage(error));
    }
  }
  return { account, provider };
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

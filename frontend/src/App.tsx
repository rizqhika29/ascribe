import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "genlayer-js";
import { Header, type Tab } from "./components/Header";
import { Gallery } from "./components/Gallery";
import { RegisterWork, type RegisterInput } from "./components/RegisterWork";
import { Portfolio } from "./components/Portfolio";
import { WorkDialog } from "./components/WorkDialog";
import { ConfigDialog } from "./components/ConfigDialog";
import { WalletDialog } from "./components/WalletDialog";
import { Spinner } from "./components/ui";
import {
  CHAIN_LABELS,
  chainNameFromEnv,
  connectWallet,
  discoverWallets,
  makeReadClient,
  makeWalletClient,
  readContract,
  walletErrorMessage,
  writeAndFinalize,
  type ChainName,
  type WalletOption,
} from "./lib/genlayer";
import { errorMessage, shortAddress, toWei } from "./lib/format";
import type { Config, License, Portfolio as PortfolioData, Stats, Work } from "./lib/types";

type Client = ReturnType<typeof createClient>;
type Toast = { kind: "ok" | "error"; text: string };

const CONTRACT_KEY = "ascribe.contract";
const CHAIN_KEY = "ascribe.chain";
const PAGE_LIMIT = 60n;
// Latest hardened deployment exercised by the live StudioNet steward run.
// Keep this in sync with .env.production; the hardcoded fallback keeps the app
// usable when a host forgets to inject VITE_ASCRIBE_ADDRESS.
const DEFAULT_CONTRACT = "0x638e2eB2d86878249c6935F6719Ca22a73B2B029";
// Previous defaults. Returning visitors can still have these saved in
// localStorage; drop them instead of silently reading a retired contract.
const RETIRED_CONTRACTS = [
  "0x427e39e1f9027baf3202dd9cf65883111d53adb9",
  "0x2E9B9e9a15dC5e9D5a2849B9BE4a43CC9fd4da2E",
];

function storedChain(): ChainName {
  const stored = localStorage.getItem(CHAIN_KEY);
  return chainNameFromEnv(stored ?? import.meta.env.VITE_CHAIN);
}

function defaultAddress(): string {
  return import.meta.env.VITE_ASCRIBE_ADDRESS?.trim() || DEFAULT_CONTRACT;
}

function storedAddress(): string {
  const stored = localStorage.getItem(CONTRACT_KEY);
  if (
    stored &&
    RETIRED_CONTRACTS.some((address) => stored.toLowerCase() === address.toLowerCase())
  ) {
    localStorage.removeItem(CONTRACT_KEY);
    return defaultAddress();
  }
  return stored || defaultAddress();
}

export default function App() {
  const [chainName, setChainName] = useState<ChainName>(storedChain);
  const [address, setAddress] = useState<string | null>(storedAddress);
  const readClient = useMemo(() => makeReadClient(chainName), [chainName]);

  const [tab, setTab] = useState<Tab>("gallery");
  const [works, setWorks] = useState<Work[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [portfolio, setPortfolio] = useState<PortfolioData | null>(null);
  const [loading, setLoading] = useState(false);

  const [account, setAccount] = useState<string | null>(null);
  const [walletClient, setWalletClient] = useState<Client | null>(null);
  const [walletProvider, setWalletProvider] = useState<Eip1193Provider | null>(null);
  const [walletOptions, setWalletOptions] = useState<WalletOption[]>([]);
  const [walletPickerOpen, setWalletPickerOpen] = useState(false);
  const [walletPickerError, setWalletPickerError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const [selected, setSelected] = useState<Work | null>(null);
  const [license, setLicense] = useState<License | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [busy, setBusy] = useState<{ label: string; phase: string } | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 7000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const readPortfolio = useCallback(
    async (who: string): Promise<PortfolioData | null> => {
      if (!address) return null;
      return readContract<PortfolioData>(readClient, {
        address,
        functionName: "get_portfolio",
        args: [who],
      });
    },
    [address, readClient],
  );

  const refresh = useCallback(async () => {
    if (!address) {
      setWorks([]);
      setStats(null);
      setConfig(null);
      setPortfolio(null);
      return;
    }
    setLoading(true);
    try {
      const [nextStats, nextConfig, nextWorks] = await Promise.all([
        readContract<Stats>(readClient, { address, functionName: "get_stats" }),
        readContract<Config>(readClient, { address, functionName: "get_config" }),
        readContract<Work[]>(readClient, {
          address,
          functionName: "get_works",
          args: [0n, PAGE_LIMIT],
        }),
      ]);
      setStats(nextStats ?? null);
      setConfig(nextConfig ?? null);
      setWorks(Array.isArray(nextWorks) ? nextWorks : []);
      if (account) setPortfolio(await readPortfolio(account));
    } catch (error) {
      setToast({ kind: "error", text: "Registry read failed: " + errorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [address, readClient, account, readPortfolio]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const provider = walletProvider ?? window.ethereum;
    if (!provider?.on) return;
    const onAccounts = (accounts: unknown) => {
      const list = accounts as string[];
      if (!list || list.length === 0) {
        setAccount(null);
        setWalletClient(null);
        setWalletProvider(null);
        setPortfolio(null);
        return;
      }
      const next = list[0];
      if (!account || next.toLowerCase() !== account.toLowerCase()) {
        setAccount(next);
        setWalletClient(makeWalletClient(chainName, next, provider));
      }
    };
    provider.on("accountsChanged", onAccounts);
    return () => provider.removeListener?.("accountsChanged", onAccounts);
  }, [account, chainName, walletProvider]);

  const loadLicense = useCallback(
    async (id: string): Promise<License | null> => {
      if (!address) return null;
      return readContract<License>(readClient, { address, functionName: "get_license", args: [id] });
    },
    [address, readClient],
  );

  const ensureWallet = async (): Promise<{ client: Client; addr: string }> => {
    if (walletClient && account) return { client: walletClient, addr: account };
    let option: WalletOption | undefined;
    if (walletProvider) {
      option = { id: "current", name: "Current wallet", provider: walletProvider };
    } else {
      const options = await discoverWallets();
      if (options.length === 0) {
        throw new Error("No EIP-1193 wallet detected. Install or unlock a wallet first.");
      }
      if (options.length > 1) {
        setWalletOptions(options);
        setWalletPickerOpen(true);
        throw new Error("Choose a wallet to continue, then retry.");
      }
      option = options[0];
    }
    if (!option) throw new Error("No EIP-1193 wallet detected. Install or unlock a wallet first.");
    const { account: addr, provider } = await connectWallet(chainName, option.provider);
    const client = makeWalletClient(chainName, addr, provider);
    setAccount(addr);
    setWalletProvider(provider);
    setWalletClient(client);
    return { client, addr };
  };

  const send = async (
    client: Client,
    label: string,
    args: { functionName: string; args?: unknown[]; value?: bigint },
  ) => {
    if (!address) throw new Error("Configure a contract address first.");
    return writeAndFinalize(
      client,
      {
        address,
        functionName: args.functionName,
        args: args.args ?? [],
        value: args.value ?? 0n,
      },
      (phase) => setBusy({ label, phase }),
    );
  };

  const confirmLicenseStatus = async (id: string, allowed: string[]) => {
    const next = await loadLicense(id);
    if (!next) throw new Error("The transaction finalized but the license could not be reloaded.");
    if (!allowed.includes(next.status)) {
      throw new Error(
        `The transaction finalized but left the license in ${next.status}; expected ${allowed.join(" or ")}.`,
      );
    }
    setLicense(next);
    return next;
  };

  const run = async (label: string, action: (client: Client, addr: string) => Promise<void>) => {
    setBusy({ label, phase: "Preparing transaction" });
    try {
      const { client, addr } = await ensureWallet();
      await action(client, addr);
      await refresh();
    } catch (error) {
      setToast({ kind: "error", text: walletErrorMessage(error) });
    } finally {
      setBusy(null);
    }
  };

  const connectWith = async (option: WalletOption) => {
    setConnecting(true);
    setWalletPickerError(null);
    try {
      const { account: addr, provider } = await connectWallet(chainName, option.provider);
      setAccount(addr);
      setWalletProvider(provider);
      setWalletClient(makeWalletClient(chainName, addr, provider));
      setWalletPickerOpen(false);
      setTab("portfolio");
    } catch (error) {
      const message = walletErrorMessage(error);
      setWalletPickerError(message);
      if (!walletPickerOpen) setToast({ kind: "error", text: message });
    } finally {
      setConnecting(false);
    }
  };

  const handleConnect = async () => {
    if (account) {
      setTab("portfolio");
      return;
    }
    setConnecting(true);
    setWalletPickerError(null);
    try {
      const options = await discoverWallets();
      if (options.length === 0) {
        throw new Error("No EIP-1193 wallet detected. Install MetaMask, Rabby, or another wallet, then refresh.");
      }
      if (options.length > 1) {
        setWalletOptions(options);
        setWalletPickerOpen(true);
        return;
      }
      await connectWith(options[0]);
    } catch (error) {
      setToast({ kind: "error", text: walletErrorMessage(error) });
    } finally {
      setConnecting(false);
    }
  };

  const disconnect = () => {
    setAccount(null);
    setWalletClient(null);
    setWalletProvider(null);
    setWalletOptions([]);
    setWalletPickerOpen(false);
    setWalletPickerError(null);
    setPortfolio(null);
  };

  const selectWork = async (work: Work) => {
    setSelected(work);
    setLicense(null);
    if (account) {
      try {
        const data = portfolio ?? (await readPortfolio(account));
        const mine = data?.licenses.find(
          (item) =>
            item.work_id === work.work_id &&
            item.licensee.toLowerCase() === account.toLowerCase(),
        );
        if (mine) setLicense(await loadLicense(mine.license_id));
      } catch {
        /* the dialog still works without a prefilled license */
      }
    }
  };

  const openLicense = async (item: License) => {
    try {
      const work = await readContract<Work>(readClient, {
        address: address as string,
        functionName: "get_work",
        args: [item.work_id],
      });
      if (!work || !work.work_id) throw new Error("That license references an unknown work.");
      setSelected(work);
      setLicense(item);
    } catch (error) {
      setToast({ kind: "error", text: errorMessage(error) });
    }
  };

  const requestLicense = async (work: Work, fee: bigint, use: string, derivative: string) => {
    await run("Requesting license", async (client, addr) => {
      await send(client, "Requesting license", {
        functionName: "request_license",
        args: [work.work_id, use, derivative],
        value: fee,
      });
      const data = await readPortfolio(addr);
      setPortfolio(data);
      const mine = data?.licenses.find(
        (item) => item.work_id === work.work_id && item.licensee.toLowerCase() === addr.toLowerCase(),
      );
      if (mine) setLicense(await loadLicense(mine.license_id));
      setToast({ kind: "ok", text: "License requested. Ask the validators for a verdict when ready." });
    });
  };

  const adjudicate = async (item: License) => {
    await run("Requesting adjudication", async (client) => {
      await send(client, "Requesting adjudication", { functionName: "adjudicate", args: [item.license_id] });
      await confirmLicenseStatus(item.license_id, ["APPROVED", "REJECTED"]);
      setToast({ kind: "ok", text: "Verdict recorded for " + item.license_id + "." });
    });
  };

  const resolveAppeal = async (item: License) => {
    await run("Resolving appeal", async (client) => {
      await send(client, "Resolving appeal", { functionName: "resolve_appeal", args: [item.license_id] });
      await confirmLicenseStatus(item.license_id, ["FINAL_APPROVED", "FINAL_REJECTED"]);
      setToast({ kind: "ok", text: "Appeal settled for " + item.license_id + "." });
    });
  };

  const reclaimAppeal = async (item: License) => {
    await run("Recovering lapsed appeal", async (client) => {
      await send(client, "Recovering lapsed appeal", {
        functionName: "reclaim_lapsed_appeal",
        args: [item.license_id],
      });
      await confirmLicenseStatus(item.license_id, ["APPEAL_LAPSED"]);
      setToast({ kind: "ok", text: "Appeal lapsed. The fee and bond were credited back." });
    });
  };

  const finalize = async (item: License) => {
    await run("Finalizing settlement", async (client) => {
      await send(client, "Finalizing settlement", { functionName: "finalize", args: [item.license_id] });
      await confirmLicenseStatus(item.license_id, ["FINAL_APPROVED", "FINAL_REJECTED"]);
      setToast({ kind: "ok", text: "Settlement finalized. Credits are withdrawable." });
    });
  };

  const cancelLicense = async (item: License) => {
    await run("Cancelling request", async (client) => {
      await send(client, "Cancelling request", { functionName: "cancel_license", args: [item.license_id] });
      await confirmLicenseStatus(item.license_id, ["CANCELLED"]);
      setToast({ kind: "ok", text: "Request cancelled; the escrow is credited back." });
    });
  };

  const appeal = async (item: License, reason: string, evidence: string) => {
    const bps =
      item.appeal_bond_bps !== undefined
        ? Number(item.appeal_bond_bps)
        : config
          ? Number(config.appeal_bond_bps)
          : 2000;
    const bond = (toWei(item.fee_wei) * BigInt(bps)) / 10000n;
    await run("Posting appeal", async (client) => {
      await send(client, "Posting appeal", {
        functionName: "appeal",
        args: [item.license_id, reason, evidence],
        value: bond,
      });
      await confirmLicenseStatus(item.license_id, ["APPEALED"]);
      setToast({ kind: "ok", text: "Appeal posted. Resolution opens when the appeal window closes." });
    });
  };

  const submitEvidence = async (item: License, url: string, note: string) => {
    await run("Submitting appeal evidence", async (client) => {
      await send(client, "Submitting appeal evidence", {
        functionName: "submit_appeal_evidence",
        args: [item.license_id, url, note],
      });
      const next = await loadLicense(item.license_id);
      if (next) setLicense(next);
      setToast({ kind: "ok", text: "Evidence added to the open appeal. The other party can still respond." });
    });
  };

  const withdraw = async () => {
    await run("Withdrawing credit", async (client) => {
      await send(client, "Withdrawing credit", { functionName: "withdraw" });
      setToast({ kind: "ok", text: "Withdrawal submitted to your wallet." });
    });
  };

  const toggleWork = async (workId: string, active: boolean) => {
    await run(active ? "Resuming work" : "Pausing work", async (client) => {
      await send(client, active ? "Resuming work" : "Pausing work", {
        functionName: "set_work_active",
        args: [workId, active],
      });
      setToast({ kind: "ok", text: "Work " + workId + (active ? " is accepting licenses." : " is paused.") });
    });
  };

  const register = async (input: RegisterInput) => {
    await run("Publishing work", async (client) => {
      await send(client, "Publishing work", {
        functionName: "register_work",
        args: [
          input.title,
          input.mediaUrl,
          input.description,
          input.terms,
          input.allowedUses,
          input.fee,
          input.attribution,
          input.derivatives,
        ],
      });
      setToast({ kind: "ok", text: "Work published. Its terms are live in the registry." });
      setTab("gallery");
    });
  };

  const lookup = async (id: string) => {
    try {
      const item = await loadLicense(id);
      if (!item || !item.license_id) {
        setToast({ kind: "error", text: "No license found with id " + id + "." });
        return;
      }
      await openLicense(item);
    } catch (error) {
      setToast({ kind: "error", text: errorMessage(error) });
    }
  };

  return (
    <div className="app">
      <Header
        tab={tab}
        onTab={setTab}
        account={account}
        connecting={connecting}
        onConnect={handleConnect}
        chain={chainName}
        onConfig={() => setConfigOpen(true)}
        address={address}
      />

      {!address ? (
        <div className="setup-banner">
          <span>
            <strong>No deployment configured.</strong> Ascribe needs a contract address before it can read the
            registry.
          </span>
          <button className="btn btn-small btn-primary" onClick={() => setConfigOpen(true)}>
            Configure
          </button>
        </div>
      ) : null}

      {tab === "gallery" ? (
        <Gallery
          works={works}
          stats={stats}
          loading={loading}
          address={address}
          account={account}
          onSelect={selectWork}
          onRegister={() => setTab("register")}
          onRefresh={() => void refresh()}
        />
      ) : null}

      {tab === "register" ? (
        <RegisterWork account={account} busy={busy?.label ?? null} onConnect={handleConnect} onSubmit={register} />
      ) : null}

      {tab === "portfolio" ? (
        <Portfolio
          portfolio={portfolio}
          account={account}
          busy={busy?.label ?? null}
          onConnect={handleConnect}
          onRegister={() => setTab("register")}
          onWithdraw={withdraw}
          onOpenLicense={openLicense}
          onToggleWork={toggleWork}
          onLookup={lookup}
          onDisconnect={disconnect}
        />
      ) : null}

      <WorkDialog
        work={selected}
        license={license}
        account={account}
        config={config}
        busy={busy?.label ?? null}
        onClose={() => setSelected(null)}
        onConnect={handleConnect}
        onRequest={requestLicense}
        onAdjudicate={adjudicate}
        onAppeal={appeal}
        onFinalize={finalize}
        onCancel={cancelLicense}
        onResolve={resolveAppeal}
        onReclaim={reclaimAppeal}
        onSubmitEvidence={submitEvidence}
        onRefreshLicense={(id) => {
          void loadLicense(id).then((next) => next && setLicense(next));
        }}
        onClearLicense={() => setLicense(null)}
      />

      <WalletDialog
        open={walletPickerOpen}
        wallets={walletOptions}
        connecting={connecting}
        error={walletPickerError}
        onChoose={(wallet) => void connectWith(wallet)}
        onClose={() => {
          if (connecting) return;
          setWalletPickerOpen(false);
          setWalletPickerError(null);
        }}
      />

      <ConfigDialog
        open={configOpen}
        address={address}
        chain={chainName}
        onClose={() => setConfigOpen(false)}
        onSave={(nextAddress, nextChain) => {
          localStorage.setItem(CONTRACT_KEY, nextAddress);
          localStorage.setItem(CHAIN_KEY, nextChain);
          setAddress(nextAddress);
          setChainName(nextChain);
          setSelected(null);
          setToast({ kind: "ok", text: "Contract set to " + shortAddress(nextAddress, 6) + " on " + CHAIN_LABELS[nextChain] + "." });
        }}
      />

      {busy ? (
        <div className="tx-dock" role="status">
          <Spinner size={18} />
          <div>
            <strong>{busy.label}</strong>
            <span>{busy.phase}</span>
          </div>
          <span className="tx-note">Consensus can take a minute. Keep this tab open.</span>
        </div>
      ) : null}

      {toast ? (
        <div className={"toast " + (toast.kind === "ok" ? "toast-ok" : "toast-error")} role="alert">
          <span>{toast.text}</span>
          <button onClick={() => setToast(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      ) : null}

      <footer className="site-footer">
        <div className="wrap footer-inner">
          <div>
            <strong>ASCRIBE</strong>
            <span>Adjudicated licensing for the agentic economy.</span>
          </div>
          <div className="footer-meta">
            <span>{CHAIN_LABELS[chainName]} · GenLayer</span>
            <span>{address ? shortAddress(address, 6) : "no contract"}</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

import { CHAIN_LABELS, type ChainName } from "../lib/genlayer";
import { shortAddress } from "../lib/format";

export type Tab = "gallery" | "register" | "portfolio";

export function Header({
  tab,
  onTab,
  account,
  connecting,
  onConnect,
  chain,
  onConfig,
  address,
}: {
  tab: Tab;
  onTab: (tab: Tab) => void;
  account: string | null;
  connecting: boolean;
  onConnect: () => void;
  chain: ChainName;
  onConfig: () => void;
  address: string | null;
}) {
  return (
    <header className="site-header">
      <div className="wrap header-inner">
        <button className="brand" onClick={() => onTab("gallery")} aria-label="Ascribe home">
          <span className="brand-mark">A</span>
          <span className="brand-text">
            <strong>ASCRIBE</strong>
            <small>the licensing court</small>
          </span>
        </button>

        <nav className="nav" aria-label="Primary">
          {(["gallery", "register", "portfolio"] as Tab[]).map((item) => (
            <button
              key={item}
              className={"nav-link" + (tab === item ? " is-active" : "")}
              onClick={() => onTab(item)}
            >
              {item === "gallery" ? "Works" : item === "register" ? "Register" : "Portfolio"}
            </button>
          ))}
        </nav>

        <div className="header-right">
          <span className="net-chip" title={address ?? "No contract configured"}>
            <span className="net-dot" />
            {CHAIN_LABELS[chain]}
          </span>
          <button className="icon-btn" onClick={onConfig} title="Contract & network settings" aria-label="Settings">
            ⚙
          </button>
          <button className={"btn btn-wallet" + (account ? " is-connected" : "")} onClick={onConnect} disabled={connecting}>
            {connecting ? "Connecting…" : account ? shortAddress(account) : "Connect wallet"}
          </button>
        </div>
      </div>
    </header>
  );
}

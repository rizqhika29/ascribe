import type { WalletOption } from "../lib/genlayer";
import { Spinner } from "./ui";

export function WalletDialog({
  open,
  wallets,
  connecting,
  error,
  onChoose,
  onClose,
}: {
  open: boolean;
  wallets: WalletOption[];
  connecting: boolean;
  error: string | null;
  onChoose: (wallet: WalletOption) => void;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (!connecting && event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal wallet-modal" role="dialog" aria-modal="true" aria-label="Choose a wallet">
        <button className="modal-close" onClick={onClose} disabled={connecting} aria-label="Close">
          ×
        </button>
        <p className="eyebrow">Connect</p>
        <h2>Choose a wallet</h2>
        <p className="page-lede">
          More than one wallet is available in this browser. Pick the one that holds the
          account you want to use. Ascribe never sees your seed phrase or private key.
        </p>
        <div className="wallet-list">
          {wallets.map((wallet) => (
            <button
              key={wallet.id}
              className="wallet-option"
              onClick={() => onChoose(wallet)}
              disabled={connecting}
            >
              {wallet.icon?.startsWith("data:image/") ? (
                <img className="wallet-icon" src={wallet.icon} alt="" />
              ) : (
                <span className="wallet-mark" aria-hidden="true">
                  {wallet.name.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="wallet-copy">
                <strong>{wallet.name}</strong>
                <small>Browser wallet</small>
              </span>
              {connecting ? <Spinner size={14} /> : <span className="wallet-arrow">→</span>}
            </button>
          ))}
        </div>
        {error ? <p className="form-error wallet-error">{error}</p> : null}
        <p className="wallet-hint">
          If your wallet is not listed, unlock it and refresh this page.
        </p>
      </div>
    </div>
  );
}

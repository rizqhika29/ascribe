import { useEffect, useState } from "react";
import { CHAINS, CHAIN_LABELS, type ChainName, makeReadClient, readContract } from "../lib/genlayer";
import { errorMessage } from "../lib/format";
import type { Stats } from "../lib/types";
import { Spinner } from "./ui";

export function ConfigDialog({
  open,
  address,
  chain,
  onClose,
  onSave,
}: {
  open: boolean;
  address: string | null;
  chain: ChainName;
  onClose: () => void;
  onSave: (address: string, chain: ChainName, stats: Stats) => void;
}) {
  const [value, setValue] = useState(address ?? "");
  const [chainValue, setChainValue] = useState<ChainName>(chain);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setValue(address ?? "");
    setChainValue(chain);
    setResult(null);
  }, [open, address, chain]);

  if (!open) return null;

  const verify = async () => {
    setResult(null);
    const clean = value.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(clean)) {
      setResult({ ok: false, message: "Enter the 0x… contract address (40 hex characters)." });
      return;
    }
    setChecking(true);
    try {
      const client = makeReadClient(chainValue);
      const stats = await readContract<Stats>(client, { address: clean, functionName: "get_stats" });
      if (!stats || stats.works === undefined) throw new Error("No get_stats response.");
      onSave(clean, chainValue, stats);
      setResult({
        ok: true,
        message: "Contract verified: " + Number(stats.works) + " works, " + Number(stats.licenses) + " licenses.",
      });
      setTimeout(onClose, 900);
    } catch (error) {
      setResult({ ok: false, message: "Could not read that contract: " + errorMessage(error) });
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="modal settings-modal" role="dialog" aria-modal="true" aria-label="Settings">
        <button className="modal-close" onClick={onClose} aria-label="Close">
          ×
        </button>
        <p className="eyebrow">Settings</p>
        <h2>Point at a deployment</h2>
        <p className="page-lede">
          Ascribe is a contract, not a hosted database. Deploy <code>contracts/ascribe.py</code>, then paste the
          address here. The address stays in this browser.
        </p>

        <label className="field">
          <span className="field-label">Contract address</span>
          <input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="0x…"
            spellCheck={false}
          />
        </label>

        <label className="field">
          <span className="field-label">Network</span>
          <select value={chainValue} onChange={(event) => setChainValue(event.target.value as ChainName)}>
            {(Object.keys(CHAINS) as ChainName[]).map((name) => (
              <option key={name} value={name}>
                {CHAIN_LABELS[name]} · chain {CHAINS[name].id}
              </option>
            ))}
          </select>
        </label>

        {result ? <p className={result.ok ? "form-ok" : "form-error"}>{result.message}</p> : null}

        <div className="settings-actions">
          <button className="btn btn-primary" onClick={verify} disabled={checking}>
            {checking ? <Spinner size={14} /> : null} Verify & use
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
        </div>

        <div className="deploy-hint">
          <span className="mono-label">deploy from the repo</span>
          <pre>
            <code>genlayer estimate-fees --json</code>
            <code>genlayer deploy --contract contracts/ascribe.py --fees "&lt;quote&gt;"</code>
          </pre>
          <p>
            See <code>README.md</code> for the full sequence, network setup, and test commands.
          </p>
        </div>
      </div>
    </div>
  );
}

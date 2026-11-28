/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ASCRIBE_ADDRESS?: string;
  readonly VITE_CHAIN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, handler: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, handler: (...args: unknown[]) => void) => void;
  isMetaMask?: boolean;
  isRabby?: boolean;
  isPhantom?: boolean;
  isCoinbaseWallet?: boolean;
  isBraveWallet?: boolean;
  providers?: Eip1193Provider[];
}

interface Window {
  ethereum?: Eip1193Provider;
}

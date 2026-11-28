import type { Num } from "./types";

export function toWei(value: Num | undefined | null): bigint {
  if (value === undefined || value === null) return 0n;
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(Math.trunc(value));
  try {
    return BigInt(value);
  } catch {
    return 0n;
  }
}

export function toNumber(value: Num | undefined | null): number {
  return Number(toWei(value));
}

export function parseGen(input: string): bigint {
  const clean = input.trim().replace(/,/g, "");
  if (!/^\d*(\.\d*)?$/.test(clean) || clean === "" || clean === ".") {
    throw new Error("Enter a valid GEN amount");
  }
  const [whole, fraction = ""] = clean.split(".");
  const padded = (fraction + "0".repeat(18)).slice(0, 18);
  return BigInt(whole || "0") * 10n ** 18n + BigInt(padded || "0");
}

export function formatGen(value: Num | undefined | null, digits = 4): string {
  const wei = toWei(value);
  const negative = wei < 0n;
  const abs = negative ? -wei : wei;
  const whole = abs / 10n ** 18n;
  const fraction = abs % 10n ** 18n;
  const fractionText = fraction.toString().padStart(18, "0").slice(0, digits).replace(/0+$/, "");
  const text = fractionText.length > 0 ? whole.toString() + "." + fractionText : whole.toString();
  return (negative ? "-" : "") + text;
}

export function formatBps(value: Num | undefined | null): string {
  return (toNumber(value) / 100).toFixed(1).replace(/\.0$/, "") + "%";
}

export function shortAddress(address: string | undefined | null, size = 4): string {
  if (!address) return "—";
  if (address.length <= 2 + size * 2) return address;
  return address.slice(0, 2 + size) + "…" + address.slice(-size);
}

export function formatDate(value: Num | undefined | null): string {
  const seconds = toNumber(value);
  if (!seconds) return "—";
  return new Date(seconds * 1000).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function secondsUntil(value: Num | undefined | null): number {
  const seconds = toNumber(value);
  if (!seconds) return 0;
  return Math.max(0, seconds - Math.floor(Date.now() / 1000));
}

export function countdown(seconds: number): string {
  if (seconds <= 0) return "closed";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return days + "d " + hours + "h";
  if (hours > 0) return hours + "h " + minutes + "m";
  return minutes + "m";
}

export function isImageUrl(url: string): boolean {
  const path = (url || "").split("?")[0].toLowerCase();
  return /\.(png|jpe?g|webp|gif|avif|svg)$/.test(path);
}

export function initials(title: string): string {
  return title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    for (const key of ["shortMessage", "details", "message", "reason"]) {
      if (typeof record[key] === "string" && record[key]) return record[key] as string;
    }
    const cause = record.cause as Record<string, unknown> | undefined;
    if (cause && typeof cause.message === "string") return cause.message;
  }
  return "Something went wrong. Check the wallet and try again.";
}

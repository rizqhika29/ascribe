import { createClient, createAccount } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ACCOUNTS_PATH = process.env.STUDIO_ACCOUNTS || resolve(ROOT, ".testnet/accounts.json");
const ADDRESS_PATH = resolve(ROOT, ".testnet/qa-address.txt");
const REPORT_PATH = resolve(ROOT, ".testnet/studio-report.json");
const CONTRACT = (process.env.ASCRIBE_QA_ADDRESS || readFileSync(ADDRESS_PATH, "utf8")).trim();
const RPC = process.env.STUDIO_RPC || "https://studio.genlayer.com/api";
const FEE = 10_000_000_000_000_000n; // 0.01 GEN
const BOND = (FEE * 2000n) / 10000n;
const RUN_ID = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
const TITLE = "Studio QA Fixture " + RUN_ID + " — Python logo";
const MEDIA = "https://www.python.org/static/community_logos/python-logo-master-v3-TM.png";
const USE = "Editorial commentary in a technical article about the Python language.";

if (!/^0x[0-9a-fA-F]{40}$/.test(CONTRACT)) throw new Error("Invalid QA contract address: " + CONTRACT);

const rawAccounts = JSON.parse(readFileSync(ACCOUNTS_PATH, "utf8"));
const roles = {};
for (const role of ["creator", "buyer", "outsider"]) {
  const entry = rawAccounts[role];
  if (!entry?.privateKey || !entry?.address) throw new Error("Missing test account: " + role);
  const account = createAccount(entry.privateKey);
  roles[role] = {
    address: entry.address.toLowerCase(),
    client: createClient({ chain: studionet, account }),
  };
}
const reader = createClient({ chain: studionet });

const report = { contract: CONTRACT, runId: RUN_ID, startedAt: new Date().toISOString(), steps: [], txs: [] };
const n = (v) => (typeof v === "bigint" ? v : BigInt(v ?? 0));
const lower = (v) => String(v || "").toLowerCase();
const same = (a, b) => lower(a) === lower(b);
function assert(condition, message) { if (!condition) throw new Error(message); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function read(functionName, args = []) {
  return await reader.readContract({ address: CONTRACT, functionName, args });
}

function receiptName(receipt) {
  return receipt?.txExecutionResultName || receipt?.txExecutionResult || receipt?.statusName || "unknown";
}
function receiptStatus(receipt) {
  return receipt?.statusName || receipt?.status_name || receipt?.status || "";
}
function isSuccessful(receipt) {
  const status = String(receiptStatus(receipt)).toUpperCase();
  const finalized = status === "FINALIZED" || status === "FINALIZED · ACCEPTED" || status === "FINALIZED_ACCEPTED" || status === "";
  return finalized && receipt?.txExecutionResultName === "FINISHED_WITH_RETURN";
}

const TRANSFER_METHODS = new Set(["withdraw", "withdraw_treasury"]);
async function genericFees(client) {
  const estimate = await client.estimateTransactionFees({
    leaderTimeunitsAllocation: 100n,
    validatorTimeunitsAllocation: 200n,
    rotations: [0n],
  });
  return { distribution: estimate.distribution, feeValue: estimate.feeValue };
}

async function write(role, functionName, args = [], value = 0n, options = {}) {
  const client = roles[role].client;
  const base = { address: CONTRACT, functionName, args, value };
  const needsGas = TRANSFER_METHODS.has(functionName);
  const fees = needsGas ? await genericFees(client) : await client.estimateTransactionFeesForWrite(base);
  const hash = await client.writeContract({ ...base, fees, ...(needsGas || options.gas ? { gas: options.gas || 10_000_000n } : {}) });
  report.txs.push({ role, functionName, phase: "sent", hash });
  const receipt = await client.waitForFinalization({ hash, interval: 2500, retries: 240 });
  report.txs.push({ role, functionName, phase: "finalized", hash, status: receiptStatus(receipt), result: receipt.txExecutionResultName });
  if (!isSuccessful(receipt)) throw new Error(functionName + " did not succeed: " + receiptName(receipt) + " (" + hash + ")");
  return { hash, receipt, fees };
}

async function expectReject(label, role, functionName, args = [], value = 0n) {
  const client = roles[role].client;
  const base = { address: CONTRACT, functionName, args, value };
  let fees = null;
  let forced = false;
  try {
    fees = await client.estimateTransactionFeesForWrite(base);
  } catch (error) {
    // Studio preflight correctly notices the revert and refuses to estimate.
    // For a real on-chain failure, send a valid generic envelope with an
    // explicit gas limit so the revert is produced and finalized on-chain.
    fees = await genericFees(client);
    forced = true;
  }
  let hash = null;
  try {
    hash = await client.writeContract({ ...base, fees, gas: 10_000_000n });
  } catch (error) {
    report.steps.push({ name: label, mode: "preflight", expected: "reject", observed: String(error.message || error).slice(0, 240) });
    return;
  }
  report.txs.push({ role, functionName, phase: "sent", hash, adversarial: true });
  let receipt = null;
  try {
    receipt = await client.waitForFinalization({ hash, interval: 2500, retries: 240 });
  } catch (error) {
    report.steps.push({ name: label, mode: "onchain", expected: "reject", hash, observed: String(error.message || error).slice(0, 240) });
    return;
  }
  report.txs.push({ role, functionName, phase: "finalized", hash, status: receiptStatus(receipt), result: receipt.txExecutionResultName, adversarial: true });
  if (isSuccessful(receipt)) throw new Error(label + " unexpectedly succeeded on-chain: " + hash);
  report.steps.push({ name: label, mode: "onchain", expected: "reject", forced, hash, observed: receiptName(receipt) });
}

async function scenario(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    report.steps.push({ name, status: "PASS", ms: Date.now() - started, detail: detail ?? null });
    process.stdout.write("PASS " + name + "\n");
  } catch (error) {
    report.steps.push({ name, status: "FAIL", ms: Date.now() - started, error: String(error.message || error) });
    process.stdout.write("FAIL " + name + " :: " + String(error.message || error) + "\n");
    throw error;
  }
}

async function main() {
  let work = null;
  let licenseId = null;
  let cancelId = null;
  let feeTemplate = null;

  await scenario("deployed source contains appeal fallback", async () => {
    const code = await reader.getContractCode(CONTRACT);
    assert(code.includes("reclaim_lapsed_appeal"), "deployed code lacks reclaim_lapsed_appeal");
    assert(code.includes("APPEAL_FALLBACK_SECS"), "deployed code lacks APPEAL_FALLBACK_SECS");
    const cfg = await read("get_config");
    assert(Number(cfg.appeal_fallback_secs) === 604800, "unexpected fallback secs: " + cfg.appeal_fallback_secs);
    assert(Number(cfg.appeal_window_secs) === 259200, "unexpected appeal window");
    return { appealFallbackSecs: Number(cfg.appeal_fallback_secs), appealWindowSecs: Number(cfg.appeal_window_secs) };
  });

  await scenario("register_work", async () => {
    const result = await write("creator", "register_work", [TITLE, MEDIA, "Public-domain QA fixture, not an authorship claim.", "Editorial use in a news or technical article. No derivatives.", "editorial", FEE, false, false]);
    feeTemplate = result.fees;
    const works = await read("get_works", [0, 20]);
    work = works.find((w) => w.title === TITLE);
    assert(work, "registered work not returned by get_works");
    assert(same(work.creator, roles.creator.address), "work creator mismatch");
    assert(n(work.min_fee_wei) === FEE, "work fee floor mismatch");
    assert(work.active === true, "work should be active");
    return { workId: work.work_id, hash: result.hash };
  });

  await scenario("outsider cannot update work", async () => {
    const before = await read("get_work", [work.work_id]);
    await expectReject("update_work by outsider", "outsider", "update_work", [work.work_id, "Hijacked", "Hijacked", "Hijacked", "all", FEE, false, true]);
    const after = await read("get_work", [work.work_id]);
    assert(after.title === before.title, "unauthorized update changed title");
    return { title: after.title };
  });

  await scenario("request rejects fee below floor", async () => {
    const before = await read("get_stats");
    await expectReject("request_license below floor", "buyer", "request_license", [work.work_id, USE, ""], FEE - 1n);
    const after = await read("get_stats");
    assert(n(after.licenses) === n(before.licenses), "failed request changed license count");
    return { licenses: Number(after.licenses) };
  });

  await scenario("request_license escrows correct fee", async () => {
    const result = await write("buyer", "request_license", [work.work_id, USE, ""], FEE);
    const licenses = await read("get_licenses", [0, 20]);
    const license = licenses.filter((l) => l.work_id === work.work_id).sort((a,b) => n(b.created_at) - n(a.created_at))[0];
    assert(license, "requested license not returned");
    licenseId = license.license_id;
    assert(license.status === "PENDING", "expected PENDING, got " + license.status);
    assert(n(license.fee_wei) === FEE, "escrowed fee mismatch");
    const stats = await read("get_stats");
    assert(n(stats.escrowed_wei) === FEE, "escrow total mismatch");
    return { licenseId, hash: result.hash, escrowWei: Number(stats.escrowed_wei) };
  });

  await scenario("outsider cannot cancel license", async () => {
    await expectReject("cancel_license by outsider", "outsider", "cancel_license", [licenseId]);
    const lic = await read("get_license", [licenseId]);
    assert(lic.status === "PENDING", "unauthorized cancel changed status");
    return { status: lic.status };
  });

  await scenario("adjudicate with real validators", async () => {
    const result = await write("outsider", "adjudicate", [licenseId]);
    const lic = await read("get_license", [licenseId]);
    assert(["APPROVED", "REJECTED"].includes(lic.status), "unexpected adjudication status: " + lic.status);
    assert(["approve", "reject"].includes(lic.decision), "unexpected decision: " + lic.decision);
    assert(lic.reasoning && lic.reasoning.length > 0, "verdict reasoning is empty");
    return { status: lic.status, decision: lic.decision, similarityBps: Number(lic.similarity_bps), complianceBps: Number(lic.compliance_bps), reasoning: String(lic.reasoning).slice(0, 240), hash: result.hash };
  });

  await scenario("finalize blocked during appeal window", async () => {
    const before = await read("get_license", [licenseId]);
    await expectReject("finalize before appeal window closes", "outsider", "finalize", [licenseId]);
    const after = await read("get_license", [licenseId]);
    assert(after.status === before.status, "early finalize changed status");
    return { status: after.status, appealDeadline: Number(after.appeal_deadline) };
  });

  await scenario("outsider cannot appeal", async () => {
    await expectReject("appeal by outsider", "outsider", "appeal", [licenseId, "I am not a party", ""], BOND);
    const lic = await read("get_license", [licenseId]);
    assert(lic.status !== "APPEALED", "outsider appeal changed status");
    return { status: lic.status };
  });

  await scenario("wrong appeal bond rejected", async () => {
    const before = await read("get_license", [licenseId]);
    await expectReject("appeal with short bond", "creator", "appeal", [licenseId, "Need review", ""], BOND - 1n);
    const after = await read("get_license", [licenseId]);
    assert(after.status === before.status, "short-bond appeal changed status");
    return { bondWei: Number(BOND), status: after.status };
  });

  await scenario("creator can post exact-bond appeal", async () => {
    const result = await write("creator", "appeal", [licenseId, "The adjudication needs a second look at scope.", ""], BOND);
    const lic = await read("get_license", [licenseId]);
    assert(lic.status === "APPEALED", "expected APPEALED, got " + lic.status);
    assert(same(lic.appeal_by, roles.creator.address), "appeal_by mismatch");
    assert(lic.appeal_by_creator === true, "appeal_by_creator should be true");
    assert(n(lic.appeal_bond_wei) === BOND, "appeal bond mismatch");
    return { status: lic.status, hash: result.hash, appealBy: lic.appeal_by };
  });

  await scenario("duplicate appeal rejected", async () => {
    await expectReject("second appeal on same license", "creator", "appeal", [licenseId, "Again", ""], BOND);
    const lic = await read("get_license", [licenseId]);
    assert(lic.status === "APPEALED", "duplicate appeal changed status");
    return { status: lic.status };
  });

  await scenario("resolve blocked until appeal window closes", async () => {
    const before = await read("get_license", [licenseId]);
    await expectReject("resolve_appeal before window", "outsider", "resolve_appeal", [licenseId]);
    const after = await read("get_license", [licenseId]);
    assert(after.status === "APPEALED", "early resolve changed status");
    assert(after.decision === before.decision, "early resolve changed decision");
    return { status: after.status, appealDeadline: Number(after.appeal_deadline) };
  });

  await scenario("lapsed reclaim blocked during grace", async () => {
    await expectReject("reclaim_lapsed_appeal before grace", "outsider", "reclaim_lapsed_appeal", [licenseId]);
    const lic = await read("get_license", [licenseId]);
    assert(lic.status === "APPEALED", "early reclaim changed status");
    return { status: lic.status };
  });

  await scenario("second request can be cancelled by licensee", async () => {
    const request = await write("buyer", "request_license", [work.work_id, USE, ""], FEE);
    const licenses = await read("get_licenses", [0, 40]);
    const pending = licenses.filter((l) => l.work_id === work.work_id && l.status === "PENDING").sort((a,b) => n(b.created_at) - n(a.created_at))[0];
    assert(pending, "second request not found");
    cancelId = pending.license_id;
    await expectReject("cancel by creator", "creator", "cancel_license", [cancelId]);
    const cancelled = await write("buyer", "cancel_license", [cancelId]);
    const lic = await read("get_license", [cancelId]);
    const credit = await read("get_credit", [roles.buyer.address]);
    assert(lic.status === "CANCELLED", "expected CANCELLED, got " + lic.status);
    assert(n(credit) === FEE, "cancel credit mismatch");
    return { licenseId: cancelId, hash: cancelled.hash, creditWei: Number(credit), requestHash: request.hash };
  });

  await scenario("double cancel rejected", async () => {
    await expectReject("second cancel", "buyer", "cancel_license", [cancelId]);
    assert((await read("get_license", [cancelId])).status === "CANCELLED", "status changed on double cancel");
    return { status: "CANCELLED" };
  });

  await scenario("withdraw pays the credit once", async () => {
    const beforeCredit = await read("get_credit", [roles.buyer.address]);
    assert(n(beforeCredit) === FEE, "expected withdrawable credit before withdrawal");
    const result = await write("buyer", "withdraw", []);
    const afterCredit = await read("get_credit", [roles.buyer.address]);
    assert(n(afterCredit) === 0n, "credit not cleared after withdrawal");
    const messages = result.receipt.messages || [];
    const payout = messages.find((message) => same(message.recipient, roles.buyer.address) && n(message.value) === FEE);
    assert(payout, "withdraw did not emit the expected external transfer message");
    let children = [];
    try { children = await roles.buyer.client.getTriggeredTransactionIds({ hash: result.hash }); } catch (error) { children = []; }
    return {
      hash: result.hash,
      beforeCreditWei: Number(beforeCredit),
      afterCreditWei: Number(afterCredit),
      externalTransfers: messages.map((message) => ({ recipient: message.recipient, valueWei: String(message.value) })),
      childTransactions: children,
    };
  });

  await scenario("withdraw with zero credit reverts on-chain", async () => {
    await expectReject("withdraw with no credit", "buyer", "withdraw", []);
    const credit = await read("get_credit", [roles.buyer.address]);
    assert(n(credit) === 0n, "zero-credit withdraw changed credit");
    return { creditWei: Number(credit) };
  });

  await scenario("outsider cannot touch owner surface", async () => {
    await expectReject("outsider configure", "outsider", "configure", [250, 100, 2000, 259200]);
    await expectReject("outsider withdraw_treasury", "outsider", "withdraw_treasury", [0]);
    const cfg = await read("get_config");
    assert(Number(cfg.platform_fee_bps) === 250, "config changed after unauthorized configure");
    return { platformFeeBps: Number(cfg.platform_fee_bps) };
  });

  await scenario("read models expose integration state", async () => {
    const works = await read("get_works", [0, 20]);
    const licenses = await read("get_licenses", [0, 40]);
    const stats = await read("get_stats");
    const portfolio = await read("get_portfolio", [roles.buyer.address]);
    assert(works.some((w) => w.work_id === work.work_id), "work missing from registry view");
    assert(licenses.some((l) => l.license_id === licenseId), "appeal license missing from list");
    assert(licenses.some((l) => l.license_id === cancelId), "cancelled license missing from list");
    assert(n(stats.escrowed_wei) === FEE + BOND, "escrow should contain the appealed fee and bond");
    assert(stats.works >= 1 && stats.licenses >= 2, "stats counts are stale");
    return { stats: Object.fromEntries(Object.entries(stats).map(([k,v]) => [k, String(v)])), portfolioKeys: Object.keys(portfolio || {}) };
  });

  report.finishedAt = new Date().toISOString();
  report.result = "PASS";
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  process.stdout.write("\nRESULT PASS " + CONTRACT + "\nREPORT " + REPORT_PATH + "\n");
}

main().catch((error) => {
  report.finishedAt = new Date().toISOString();
  report.result = "FAIL";
  report.fatal = String(error.stack || error);
  try { writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2)); } catch {}
  process.stdout.write("\nRESULT FAIL " + String(error.message || error) + "\nREPORT " + REPORT_PATH + "\n");
  process.exitCode = 1;
});

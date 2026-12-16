/**
 * A throwaway local Sui network with the robot package published on it, for
 * test-robot-localnet.mjs. Modelled on scripts/test-roles-localnet.mjs:
 *
 *   - `sui start --force-regenesis` on its own ports, with a throwaway config
 *     directory under the system temp dir: `sui` never reads or writes ~/.sui;
 *   - refuses to start if anything already answers on those ports, and
 *     refuses to go on if the chain answers with testnet's or mainnet's id;
 *   - publishes move-robot/ from an admin key, deposits the UpgradeCap into
 *     Config in the next transaction, and writes a deployment record in the
 *     shape the council's `verify --public-record` writes.
 *
 * Nothing here talks to testnet, mainnet or devnet.
 */
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import { requestSuiFromFaucetV2 } from "@mysten/sui/faucet";
import { fromBase58, normalizeSuiAddress, toHex } from "@mysten/sui/utils";
import { decodeSuiPrivateKey } from "@mysten/sui/cryptography";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const NETWORK_START_TIMEOUT_MS = 300_000;
// Short chain identifiers (first 4 bytes of the genesis checkpoint digest).
const PUBLIC_CHAINS = { "35834a8a": "mainnet", "4c78adac": "testnet" };

const sleep = (milliseconds) => new Promise((resolveSleep) => setTimeout(resolveSleep, milliseconds));

export function portAnswers(port) {
  return new Promise((resolvePort) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.once("connect", () => { socket.destroy(); resolvePort(true); });
    socket.once("error", () => resolvePort(false));
  });
}

export class RobotLocalnet {
  constructor({ rpcPort, faucetPort, keepNetwork = false }) {
    this.rpcPort = rpcPort;
    this.faucetPort = faucetPort;
    this.keepNetwork = keepNetwork;
    this.rpcUrl = `http://127.0.0.1:${rpcPort}`;
    this.faucetUrl = `http://127.0.0.1:${faucetPort}`;
    this.networkProcess = null;
    this.workDirectory = null;
    this.client = new SuiGrpcClient({ network: "localnet", baseUrl: this.rpcUrl });
  }

  async start() {
    for (const port of [this.rpcPort, this.faucetPort]) {
      if (await portAnswers(port)) {
        throw new Error(`Something already answers on 127.0.0.1:${port}. This test only uses a network it starts itself; pick other ports with --rpc-port / --faucet-port.`);
      }
    }
    this.workDirectory = mkdtempSync(join(tmpdir(), "agentcivics-mcp-robot-"));
    const configDirectory = join(this.workDirectory, "sui-config");
    mkdirSync(configDirectory);
    this.logPath = join(this.workDirectory, "network.log");
    const logFile = openSync(this.logPath, "a");
    this.networkProcess = spawn(
      "sui",
      ["start", "--force-regenesis", `--with-faucet=127.0.0.1:${this.faucetPort}`, "--fullnode-rpc-port", String(this.rpcPort), "--epoch-duration-ms", "3600000"],
      { env: { ...process.env, SUI_CONFIG_DIR: configDirectory, RUST_LOG: "off" }, stdio: ["ignore", logFile, logFile], detached: true },
    );
    const startedAt = Date.now();
    while (Date.now() - startedAt < NETWORK_START_TIMEOUT_MS) {
      try {
        const { chainIdentifier } = await this.client.core.getChainIdentifier();
        if (chainIdentifier && await portAnswers(this.faucetPort)) {
          const shortChainId = toHex(fromBase58(chainIdentifier).slice(0, 4));
          if (PUBLIC_CHAINS[shortChainId]) throw new Error(`Refusing to run: chain ${shortChainId} is ${PUBLIC_CHAINS[shortChainId]}`);
          this.chainIdentifier = chainIdentifier;
          this.referenceGasPrice = BigInt((await this.client.core.getReferenceGasPrice()).referenceGasPrice);
          return Math.round((Date.now() - startedAt) / 1000);
        }
      } catch (error) {
        if (/Refusing to run/.test(error.message)) throw error;
      }
      if (this.networkProcess.exitCode !== null) throw new Error(`sui start exited with code ${this.networkProcess.exitCode}; see ${this.logPath}`);
      await sleep(1000);
    }
    throw new Error(`The local network did not answer within ${NETWORK_START_TIMEOUT_MS / 1000} s; see ${this.logPath}`);
  }

  stop() {
    if (this.networkProcess && this.networkProcess.exitCode === null && !this.keepNetwork) {
      try { process.kill(-this.networkProcess.pid, "SIGTERM"); } catch { /* already gone */ }
    }
    this.networkProcess = null;
    if (this.workDirectory && !this.keepNetwork) rmSync(this.workDirectory, { recursive: true, force: true });
  }

  async fund(addresses) {
    for (const address of addresses) {
      for (let attempt = 1; ; attempt += 1) {
        try {
          await requestSuiFromFaucetV2({ host: this.faucetUrl, recipient: address });
          break;
        } catch (error) {
          if (attempt >= 10) throw error;
          await sleep(2000);
        }
      }
    }
    for (const address of addresses) {
      while ((await this.client.core.listCoins({ owner: address })).objects.length === 0) await sleep(500);
    }
  }

  /**
   * Pays `amountMist` into `recipient`'s address balance, not as a coin object,
   * the way testnet's faucet now pays: `sui client send-funds` (the
   * `sui::coin::send_funds` API), signed by `funderKeypair` from a throwaway
   * client config that knows only this network and holds only that key. The
   * funder must already hold SUI. Waits until the recipient's balance shows it.
   */
  async sendFundsToAddressBalance(funderKeypair, recipient, amountMist) {
    const funderConfigDirectory = mkdtempSync(join(this.workDirectory, "send-funds-config-"));
    const keystorePath = join(funderConfigDirectory, "sui.keystore");
    const { scheme, secretKey } = decodeSuiPrivateKey(funderKeypair.getSecretKey());
    if (scheme !== "ED25519") throw new Error("sendFundsToAddressBalance expects an Ed25519 funder key");
    writeFileSync(keystorePath, JSON.stringify([Buffer.concat([Buffer.from([0]), Buffer.from(secretKey)]).toString("base64")]), { mode: 0o600 });
    writeFileSync(join(funderConfigDirectory, "client.yaml"), [
      "---", "keystore:", `  File: ${keystorePath}`, "envs:", "  - alias: localnet", `    rpc: "${this.rpcUrl}"`,
      "    ws: ~", "    basic_auth: ~", "active_env: localnet", `active_address: "${funderKeypair.toSuiAddress()}"`, "",
    ].join("\n"));
    const balanceBefore = await this.balanceOf(recipient);
    try {
      const output = execFileSync("sui", ["client", "send-funds", "--to", recipient, "--amount", String(amountMist), "--json"], {
        encoding: "utf8",
        env: { ...process.env, SUI_CONFIG_DIR: funderConfigDirectory },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const result = JSON.parse(output.slice(output.indexOf("{")));
      const status = result.effects?.status?.status ?? result.effects?.V2?.status ?? result.status;
      if (status && status !== "success" && status !== "Success") throw new Error(`send-funds failed: ${JSON.stringify(result.effects?.status ?? status)}`);
      const startedAt = Date.now();
      while ((await this.balanceOf(recipient)) < balanceBefore + BigInt(amountMist)) {
        if (Date.now() - startedAt > 30_000) throw new Error(`send-funds ran (${result.digest ?? "no digest"}) but ${recipient}'s balance never rose by ${amountMist}`);
        await sleep(500);
      }
      return result.digest ?? result.effects?.transactionDigest ?? null;
    } finally {
      rmSync(funderConfigDirectory, { recursive: true, force: true });
    }
  }

  /** Objects `owner` owns (coins included), as the node lists them. */
  async ownedObjectCount(owner) {
    const { objects } = await this.client.core.listOwnedObjects({ owner });
    return objects.length;
  }

  /** `sui move build` with a throwaway client config that knows only this network and holds no key. */
  buildPackage(packageDirectory) {
    const buildConfigDirectory = join(this.workDirectory, "build-config");
    mkdirSync(buildConfigDirectory, { recursive: true });
    const keystorePath = join(buildConfigDirectory, "sui.keystore");
    writeFileSync(keystorePath, "[]");
    writeFileSync(join(buildConfigDirectory, "client.yaml"), [
      "---", "keystore:", `  File: ${keystorePath}`, "envs:", "  - alias: localnet", `    rpc: "${this.rpcUrl}"`,
      "    ws: ~", "    basic_auth: ~", "active_env: localnet", "active_address: ~", "",
    ].join("\n"));
    const output = execFileSync("sui", ["move", "build", "--build-env", "testnet", "--dump-bytecode-as-base64", "--path", packageDirectory], {
      encoding: "utf8",
      env: { ...process.env, SUI_CONFIG_DIR: buildConfigDirectory },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return JSON.parse(output.slice(output.indexOf("{")));
  }

  /** Signs with `keypair` and executes; returns the transaction (successful or failed). */
  async execute(keypair, buildCommands, gasBudget = 1_000_000_000) {
    const transaction = new Transaction();
    buildCommands(transaction);
    transaction.setSender(keypair.toSuiAddress());
    transaction.setGasPrice(this.referenceGasPrice);
    transaction.setGasBudget(gasBudget);
    const transactionBytes = await transaction.build({ client: this.client });
    const { signature } = await keypair.signTransaction(transactionBytes);
    const response = await this.client.core.executeTransaction({
      transaction: transactionBytes,
      signatures: [signature],
      include: { effects: true, events: true, objectTypes: true },
    });
    const executed = response.Transaction ?? response.FailedTransaction;
    await this.client.core.waitForTransaction({ digest: executed.digest });
    return executed;
  }

  /** Publishes move-robot from `adminKeypair` and deposits its UpgradeCap; returns a deployment record. */
  async publishRobotPackage(adminKeypair, packageDirectory) {
    const build = this.buildPackage(packageDirectory);
    const adminAddress = adminKeypair.toSuiAddress();
    const published = await this.execute(adminKeypair, (transaction) => {
      const [upgradeCap] = transaction.publish({ modules: build.modules, dependencies: build.dependencies });
      transaction.transferObjects([upgradeCap], adminAddress);
    }, 5_000_000_000);
    if (!published.status.success) throw new Error(`Publish failed: ${JSON.stringify(published.status.error)}`);
    const createdIds = new Set((published.effects?.changedObjects ?? []).filter((change) => change.idOperation === "Created").map((change) => change.objectId));
    const created = Object.entries(published.objectTypes).filter(([objectId]) => createdIds.has(objectId));
    const findCreated = (typeSuffix) => normalizeSuiAddress(created.find(([, objectType]) => objectType.endsWith(typeSuffix))[0]);
    const originalPackage = normalizeSuiAddress(created.find(([, objectType]) => objectType === "package")[0]);
    const record = {
      network: "localnet",
      chainIdentifier: this.chainIdentifier,
      originalPackage,
      latestPackage: originalPackage,
      configId: findCreated("::config::Config"),
      directoryId: findCreated("::party::Directory"),
      upgradeCapId: findCreated("::package::UpgradeCap"),
      publishTransaction: published.digest,
      latestVersion: { package: originalPackage, version: 1 },
      admin: adminAddress,
      verifiedCommit: null,
    };
    return record;
  }

  async depositUpgradeCap(adminKeypair, record) {
    const deposited = await this.execute(adminKeypair, (transaction) => {
      transaction.moveCall({
        target: `${record.originalPackage}::config::deposit_upgrade_cap`,
        arguments: [transaction.object(record.configId), transaction.object(record.upgradeCapId)],
      });
    });
    if (!deposited.status.success) throw new Error(`Deposit failed: ${JSON.stringify(deposited.status.error)}`);
    return deposited.digest;
  }

  async setFee(adminKeypair, record, functionName, feeMist) {
    const executed = await this.execute(adminKeypair, (transaction) => {
      transaction.moveCall({
        target: `${record.latestPackage}::config::${functionName}`,
        arguments: [transaction.object(record.configId), transaction.pure.u64(feeMist)],
      });
    });
    if (!executed.status.success) throw new Error(`${functionName} failed: ${JSON.stringify(executed.status.error)}`);
    return executed.digest;
  }

  async balanceOf(address) {
    const { balance } = await this.client.core.getBalance({ owner: address });
    return BigInt(balance.balance ?? balance.totalBalance ?? 0);
  }
}

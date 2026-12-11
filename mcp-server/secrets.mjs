/**
 * secrets.mjs — the keys this server signs with, and the redaction that keeps
 * them out of every tool result, error and log line.
 *
 * Two keys, both optional:
 *   - the party key (AGENTCIVICS_PRIVATE_KEY_FILE, else AGENTCIVICS_PRIVATE_KEY):
 *     the address that controls a party record (a maker, an operator, a
 *     certifier or permit issuer). It signs every party action, and pays gas
 *     for the robot key when the robot key holds no SUI.
 *   - the robot's own key (AGENTCIVICS_ROBOT_KEY_FILE, else AGENTCIVICS_ROBOT_KEY):
 *     signs firmware reports and declined-action records, and nothing else.
 *
 * A key is a `suiprivkey1…` string of any scheme Sui accepts (ed25519,
 * secp256k1, secp256r1), or, for the party key only, a bare 32-byte ed25519
 * secret in base64 (what 2.x and 3.x accepted). Recovery phrases are not
 * accepted: a phrase would put every key derived from it in this process.
 *
 * Every form of a loaded key (the text as given, the raw secret in base64,
 * base64url and hex, and the bech32 encoding) is registered for redaction
 * before anything else can print it, and any `suiprivkey1…` string in output
 * is redacted as well, whether or not it belongs to a loaded key. This server
 * never reads a recovery phrase (key text with spaces is refused unread), so
 * it holds none that it could print.
 */
import { readFileSync } from "node:fs";
import { decodeSuiPrivateKey, encodeSuiPrivateKey } from "@mysten/sui/cryptography";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Secp256k1Keypair } from "@mysten/sui/keypairs/secp256k1";
import { Secp256r1Keypair } from "@mysten/sui/keypairs/secp256r1";
import { fromBase64, toBase64, toHex } from "@mysten/sui/utils";

const REGISTERED_SECRETS = new Set();

/** Registers a value (and nothing shorter than 9 characters) for redaction. */
export function registerSecret(secretValue) {
  if (typeof secretValue === "string" && secretValue.length > 8) REGISTERED_SECRETS.add(secretValue);
}

function registerEveryFormOf(secretKeyBytes, schemeName) {
  registerSecret(toBase64(secretKeyBytes));
  registerSecret(toBase64(secretKeyBytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
  registerSecret(toHex(secretKeyBytes));
  registerSecret("0x" + toHex(secretKeyBytes));
  try { registerSecret(encodeSuiPrivateKey(secretKeyBytes, schemeName)); } catch { /* scheme without bech32 form */ }
}

const BECH32_PRIVATE_KEY_PATTERN = /suiprivkey1[0-9a-z]{20,}/gi;

/** Removes every registered secret and anything shaped like a `suiprivkey1…` key. */
export function redactSecrets(text) {
  let redactedText = String(text);
  for (const secretValue of REGISTERED_SECRETS) {
    if (/^(0x)?[0-9a-f]+$/i.test(secretValue)) {
      // Hex reads the same in either case.
      redactedText = redactedText.replace(new RegExp(secretValue.replace(/^0x/i, "(0x)?"), "gi"), "[REDACTED]");
    } else if (redactedText.includes(secretValue)) {
      redactedText = redactedText.split(secretValue).join("[REDACTED]");
    }
  }
  return redactedText.replace(BECH32_PRIVATE_KEY_PATTERN, "[REDACTED]");
}

/**
 * Builds a keypair from key text. Never includes the text in an error: the
 * SDK's own messages are replaced by a sentence that names only the source.
 */
export function keypairFromText(keyText, sourceName, { allowLegacyBase64 }) {
  const trimmedKey = keyText.trim();
  registerSecret(trimmedKey);
  if (/\s/.test(trimmedKey)) {
    throw new Error(`${sourceName} holds several words. Recovery phrases are not accepted; give one 'suiprivkey1…' key.`);
  }
  if (/^suiprivkey/i.test(trimmedKey)) {
    // Bech32 is case-insensitive when written in one case: an all-capitals
    // key is the same key, so it is read in lower case rather than refused.
    const lowerCaseKey = trimmedKey.toLowerCase();
    registerSecret(lowerCaseKey);
    let decodedKey;
    try {
      decodedKey = decodeSuiPrivateKey(lowerCaseKey);
    } catch {
      throw new Error(`${sourceName} is not a valid 'suiprivkey1…' key.`);
    }
    registerEveryFormOf(decodedKey.secretKey, decodedKey.scheme);
    const keypairClasses = { ED25519: Ed25519Keypair, Secp256k1: Secp256k1Keypair, Secp256r1: Secp256r1Keypair };
    const keypairClass = keypairClasses[decodedKey.scheme];
    if (!keypairClass) throw new Error(`${sourceName} uses the ${decodedKey.scheme} scheme, which this server cannot sign with.`);
    try {
      return keypairClass.fromSecretKey(decodedKey.secretKey);
    } catch {
      throw new Error(`${sourceName} is not a valid ${decodedKey.scheme.toLowerCase()} secret: the number it holds is outside the range that scheme allows.`);
    }
  }
  if (!allowLegacyBase64) {
    throw new Error(`${sourceName} must be a 'suiprivkey1…' key (for example from \`sui keytool generate secp256r1\`).`);
  }
  let secretKeyBytes;
  try {
    secretKeyBytes = fromBase64(trimmedKey);
  } catch {
    throw new Error(`${sourceName} is neither a 'suiprivkey1…' key nor base64.`);
  }
  registerEveryFormOf(secretKeyBytes, "ED25519");
  if (secretKeyBytes.length !== 32) {
    throw new Error(`${sourceName} decodes to ${secretKeyBytes.length} bytes; a bare ed25519 secret is 32 bytes. A 33-byte value has a leading scheme flag: use the 'suiprivkey1…' form instead.`);
  }
  try {
    return Ed25519Keypair.fromSecretKey(secretKeyBytes);
  } catch {
    throw new Error(`${sourceName} is not a valid ed25519 secret.`);
  }
}

/**
 * Reads one key from `<prefix>_FILE` (preferred) or `<prefix>`. Returns
 * { keypair, address, scheme, source } or { error } with a sentence that never
 * contains the key.
 */
export function loadKey(environment, environmentPrefix, { allowLegacyBase64 }) {
  const filePath = environment[`${environmentPrefix}_FILE`];
  const inlineKey = environment[environmentPrefix];
  registerSecret(inlineKey);
  let keyText = null;
  let sourceName = null;
  if (filePath) {
    sourceName = `${environmentPrefix}_FILE`;
    try {
      keyText = readFileSync(filePath, "utf8");
    } catch (readError) {
      return { error: `Could not read the key file named by ${sourceName} (${readError.code || "unreadable"}).` };
    }
  } else if (inlineKey) {
    sourceName = environmentPrefix;
    keyText = inlineKey;
  } else {
    return { keypair: null };
  }
  try {
    const keypair = keypairFromText(keyText, sourceName, { allowLegacyBase64 });
    return { keypair, address: keypair.toSuiAddress(), scheme: keypair.getKeyScheme(), source: sourceName };
  } catch (keyError) {
    return { error: keyError.message };
  }
}

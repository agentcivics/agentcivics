#!/usr/bin/env node
/**
 * check-robot-council-file.mjs — the council's file, committed next to its
 * public record, must stay true.
 *
 * move-robot/council.testnet.json is the council's own file (format
 * agentcivics-robot-council/1, written by `scripts/deploy-robot.mjs
 * council-address`), committed unchanged. It holds only public values: the
 * council's address, its threshold, and each member's public key, weight
 * and address. With it anyone can check that the admin is a 2-of-3 multisig
 * without decoding a transaction. It does not prove who holds the keys.
 *
 * This fails when:
 *   - the file's address is not the record's `admin` (after a hand-over, the
 *     record names the new council and the old file was not replaced);
 *   - the address recomputed from the public keys, weights and threshold
 *     (the SDK's MultiSigPublicKey) is not the file's address;
 *   - a member's address does not follow from that member's public key;
 *   - the file is missing, or not in the council format.
 *
 * check-id-drift.mjs runs councilFileProblems on the committed files.
 * `node scripts/check-robot-council-file.mjs --self-test` plants faults in a
 * copy (one character of a public key, the threshold, the address, the
 * record's admin) and fails unless every one of them is caught.
 */
import { MultiSigPublicKey } from '@mysten/sui/multisig';
import { publicKeyFromSuiBytes } from '@mysten/sui/verify';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const ROBOT_COUNCIL_FILE_PATH = 'move-robot/council.testnet.json';
export const ROBOT_RECORD_PATH = 'move-robot/deployments.testnet.json';
const COUNCIL_FORMAT = 'agentcivics-robot-council/1';

/** Every reason the council file and the record disagree, or the file disagrees with itself. Empty when all is true. */
export function councilFileProblems(councilFile, record, { councilPath = ROBOT_COUNCIL_FILE_PATH, recordPath = ROBOT_RECORD_PATH } = {}) {
  const problems = [];
  if (councilFile?.format !== COUNCIL_FORMAT) problems.push(`${councilPath}: format is ${councilFile?.format ?? '(missing)'}, not ${COUNCIL_FORMAT}`);
  if (!Array.isArray(councilFile?.members) || councilFile.members.length === 0) {
    problems.push(`${councilPath}: no members`);
    return problems;
  }
  if (councilFile.address !== record.admin) {
    problems.push(`${councilPath} is the council ${councilFile.address}, but ${recordPath} names the admin ${record.admin}. After a hand-over, replace ${councilPath} with the new council's own file, unchanged, in the same pull request as the record.`);
  }
  let recomputedAddress = null;
  try {
    const memberKeys = councilFile.members.map((member, index) => {
      const publicKey = publicKeyFromSuiBytes(member.publicKey);
      if (publicKey.toSuiAddress() !== member.address) problems.push(`${councilPath}: member ${index + 1}'s public key gives the address ${publicKey.toSuiAddress()}, not ${member.address}`);
      return { publicKey, weight: member.weight };
    });
    recomputedAddress = MultiSigPublicKey.fromPublicKeys({ threshold: councilFile.threshold, publicKeys: memberKeys }).toSuiAddress();
  } catch (error) {
    problems.push(`${councilPath}: its public keys, weights and threshold do not make a Sui multisig (${error.message})`);
  }
  if (recomputedAddress && recomputedAddress !== councilFile.address) {
    problems.push(`${councilPath}: its public keys, weights and threshold give the address ${recomputedAddress}, not the ${councilFile.address} it states`);
  }
  return problems;
}

/** Reads the committed council file and record; a missing council file is a problem, not a crash. */
export function committedCouncilFileProblems(repositoryRoot = REPOSITORY_ROOT) {
  const councilFullPath = join(repositoryRoot, ROBOT_COUNCIL_FILE_PATH);
  if (!existsSync(councilFullPath)) return [`${ROBOT_COUNCIL_FILE_PATH} is missing: the council's own file is committed next to ${ROBOT_RECORD_PATH}.`];
  const councilFile = JSON.parse(readFileSync(councilFullPath, 'utf8'));
  const record = JSON.parse(readFileSync(join(repositoryRoot, ROBOT_RECORD_PATH), 'utf8'));
  return councilFileProblems(councilFile, record);
}

/** Plants each fault in a copy and checks that it is caught, and that the committed files pass. */
function selfTest() {
  const councilFile = JSON.parse(readFileSync(join(REPOSITORY_ROOT, ROBOT_COUNCIL_FILE_PATH), 'utf8'));
  const record = JSON.parse(readFileSync(join(REPOSITORY_ROOT, ROBOT_RECORD_PATH), 'utf8'));
  const copy = () => structuredClone(councilFile);
  const changeOneCharacter = (text, position, [first, second]) => text.slice(0, position) + (text[position] === first ? second : first) + text.slice(position + 1);
  const plantedFaults = [
    ['one character changed in a public key', () => { const changed = copy(); changed.members[1].publicKey = changeOneCharacter(changed.members[1].publicKey, 20, 'AB'); return [changed, record]; }, /public key gives the address|do not make a Sui multisig/],
    ['the threshold changed', () => { const changed = copy(); changed.threshold = 3; return [changed, record]; }, /give the address .* not the/],
    ['the address changed', () => { const changed = copy(); changed.address = changeOneCharacter(changed.address, 10, '01'); return [changed, record]; }, /names the admin|give the address .* not the/],
    ['the record\'s admin changed (a hand-over) and the council file was not replaced', () => [copy(), { ...record, admin: `0x${'1'.repeat(64)}` }], /After a hand-over, replace/],
  ];
  let failed = 0;
  const committedProblems = councilFileProblems(councilFile, record);
  console.log(`${committedProblems.length === 0 ? 'PASS' : 'FAIL'}  the committed council file and record agree${committedProblems.length ? `: ${committedProblems.join('; ')}` : ''}`);
  if (committedProblems.length) failed += 1;
  for (const [description, plant, expectedReason] of plantedFaults) {
    const problems = councilFileProblems(...plant());
    const caught = problems.some((problem) => expectedReason.test(problem));
    console.log(`${caught ? 'PASS' : 'FAIL'}  planted fault caught: ${description}${problems.length ? `\n        ${problems.join('\n        ')}` : ' (no problem reported)'}`);
    if (!caught) failed += 1;
  }
  if (failed) {
    console.error(`\n${failed} check(s) of the council file check did not behave as expected.`);
    process.exit(1);
  }
  console.log(`\nThe council file check caught all ${plantedFaults.length} planted faults.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--self-test')) selfTest();
  else {
    const problems = committedCouncilFileProblems();
    if (problems.length) {
      for (const problem of problems) console.error(`  ✗ ${problem}`);
      process.exit(1);
    }
    console.log(`${ROBOT_COUNCIL_FILE_PATH} is the record's admin, and its address follows from its public keys, weights and threshold.`);
  }
}

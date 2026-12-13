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
 *   - the file is no longer the council's file as written: a key outside
 *     format, address, threshold and members[publicKey, weight, address],
 *     a threshold or weight that is not an integer, or bytes that differ
 *     from the form the tool writes (JSON.stringify(file, null, 2) + '\n');
 *   - the file is missing, or is not JSON.
 *
 * check-id-drift.mjs runs councilFileProblems on the committed files.
 * `node scripts/check-robot-council-file.mjs --self-test` plants faults in a
 * copy (one character of a public key, the threshold, the address, the
 * record's admin, an added field, a threshold typed as text, other
 * whitespace) and fails unless every one of them is caught. It ends with the
 * line "The council file check caught all N planted faults", which CI
 * requires, so a self-test that did not run fails the step.
 */
import { MultiSigPublicKey } from '@mysten/sui/multisig';
import { publicKeyFromSuiBytes } from '@mysten/sui/verify';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const ROBOT_COUNCIL_FILE_PATH = 'move-robot/council.testnet.json';
export const ROBOT_RECORD_PATH = 'move-robot/deployments.testnet.json';
const COUNCIL_FORMAT = 'agentcivics-robot-council/1';
const COUNCIL_KEYS = ['format', 'address', 'threshold', 'members'];
const MEMBER_KEYS = ['publicKey', 'weight', 'address'];

/** Every reason the council file and the record disagree, or the file disagrees with itself. Empty when all is true. */
export function councilFileProblems(councilFile, record, { councilPath = ROBOT_COUNCIL_FILE_PATH, recordPath = ROBOT_RECORD_PATH } = {}) {
  const problems = [];
  if (councilFile?.format !== COUNCIL_FORMAT) problems.push(`${councilPath}: format is ${councilFile?.format ?? '(missing)'}, not ${COUNCIL_FORMAT}`);
  if (!Array.isArray(councilFile?.members) || councilFile.members.length === 0) {
    problems.push(`${councilPath}: no members`);
    return problems;
  }
  const extraKeys = Object.keys(councilFile).filter((key) => !COUNCIL_KEYS.includes(key));
  if (extraKeys.length) problems.push(`${councilPath}: holds ${extraKeys.join(', ')}, which a council file does not have (only ${COUNCIL_KEYS.join(', ')}). Commit the council's own file, unchanged.`);
  councilFile.members.forEach((member, index) => {
    const extraMemberKeys = Object.keys(member ?? {}).filter((key) => !MEMBER_KEYS.includes(key));
    if (extraMemberKeys.length) problems.push(`${councilPath}: member ${index + 1} holds ${extraMemberKeys.join(', ')}, which a council file does not have (only ${MEMBER_KEYS.join(', ')}). Commit the council's own file, unchanged.`);
    if (!Number.isInteger(member?.weight)) problems.push(`${councilPath}: member ${index + 1}'s weight is ${JSON.stringify(member?.weight)}, not a whole number`);
  });
  if (!Number.isInteger(councilFile.threshold)) problems.push(`${councilPath}: threshold is ${JSON.stringify(councilFile.threshold)}, not a whole number`);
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

/** The council file's text: it must parse, and be byte for byte the form the tool writes; then councilFileProblems. */
export function councilTextProblems(councilText, record, { councilPath = ROBOT_COUNCIL_FILE_PATH, recordPath = ROBOT_RECORD_PATH } = {}) {
  let councilFile;
  try {
    councilFile = JSON.parse(councilText);
  } catch (error) {
    return [`${councilPath} is not JSON (${error.message}). Commit the council's own file, unchanged.`];
  }
  const problems = [];
  if (councilText !== `${JSON.stringify(councilFile, null, 2)}\n`) {
    problems.push(`${councilPath}: its bytes differ from the form the tool writes (two-space indentation, keys in the tool's order, one newline at the end). Commit the council's own file, unchanged.`);
  }
  return [...problems, ...councilFileProblems(councilFile, record, { councilPath, recordPath })];
}

/** Reads the committed council file and record; a missing or malformed council file is a problem, not a crash. */
export function committedCouncilFileProblems(repositoryRoot = REPOSITORY_ROOT) {
  const councilFullPath = join(repositoryRoot, ROBOT_COUNCIL_FILE_PATH);
  if (!existsSync(councilFullPath)) return [`${ROBOT_COUNCIL_FILE_PATH} is missing: the council's own file is committed next to ${ROBOT_RECORD_PATH}.`];
  let record;
  try {
    record = JSON.parse(readFileSync(join(repositoryRoot, ROBOT_RECORD_PATH), 'utf8'));
  } catch (error) {
    return [`${ROBOT_RECORD_PATH} cannot be read as JSON (${error.message}), so the council file cannot be checked against it.`];
  }
  return councilTextProblems(readFileSync(councilFullPath, 'utf8'), record);
}

/** Plants each fault in a copy and checks that it is caught, and that the committed files pass. */
function selfTest() {
  const councilText = readFileSync(join(REPOSITORY_ROOT, ROBOT_COUNCIL_FILE_PATH), 'utf8');
  const councilFile = JSON.parse(councilText);
  const record = JSON.parse(readFileSync(join(REPOSITORY_ROOT, ROBOT_RECORD_PATH), 'utf8'));
  const copy = () => structuredClone(councilFile);
  // Each planted fault gives the file's text and the record; a changed object is written in the tool's own form.
  const asWritten = (changed) => `${JSON.stringify(changed, null, 2)}\n`;
  const changeOneCharacter = (text, position, [first, second]) => text.slice(0, position) + (text[position] === first ? second : first) + text.slice(position + 1);
  const plantedFaults = [
    ['one character changed in a public key', () => { const changed = copy(); changed.members[1].publicKey = changeOneCharacter(changed.members[1].publicKey, 20, 'AB'); return [asWritten(changed), record]; }, /public key gives the address|do not make a Sui multisig/],
    ['the threshold changed', () => { const changed = copy(); changed.threshold = 3; return [asWritten(changed), record]; }, /give the address .* not the/],
    ['the address changed', () => { const changed = copy(); changed.address = changeOneCharacter(changed.address, 10, '01'); return [asWritten(changed), record]; }, /names the admin|give the address .* not the/],
    ['the record\'s admin changed (a hand-over) and the council file was not replaced', () => [councilText, { ...record, admin: `0x${'1'.repeat(64)}` }], /After a hand-over, replace/],
    ['a field added to the file (a note)', () => { const changed = copy(); changed.note = 'this council is held by three independent people'; return [asWritten(changed), record]; }, /holds note, which a council file does not have/],
    ['a field added to a member (a holder)', () => { const changed = copy(); changed.members[0].holder = 'Alice'; return [asWritten(changed), record]; }, /member 1 holds holder/],
    ['the threshold written as text ("2")', () => { const changed = copy(); changed.threshold = '2'; return [asWritten(changed), record]; }, /threshold is "2", not a whole number/],
    ['a weight written as 1.5', () => { const changed = copy(); changed.members[2].weight = 1.5; return [asWritten(changed), record]; }, /member 3's weight is 1.5, not a whole number/],
    ['tabs instead of spaces, values unchanged', () => [`${JSON.stringify(councilFile, null, '\t')}\n`, record], /bytes differ from the form the tool writes/],
    ['not JSON (a trailing comma)', () => [councilText.replace(/\n}\n$/, ',\n}\n'), record], /is not JSON/],
  ];
  let failed = 0;
  const committedProblems = councilTextProblems(councilText, record);
  console.log(`${committedProblems.length === 0 ? 'PASS' : 'FAIL'}  the committed council file and record agree${committedProblems.length ? `: ${committedProblems.join('; ')}` : ''}`);
  if (committedProblems.length) failed += 1;
  for (const [description, plant, expectedReason] of plantedFaults) {
    const problems = councilTextProblems(...plant());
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

// Run as a script (also through a symlink), not when imported by check-id-drift.mjs.
const invokedPath = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : null;
if (invokedPath && invokedPath === realpathSync(fileURLToPath(import.meta.url))) {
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

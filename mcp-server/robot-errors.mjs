/**
 * robot-errors.mjs — every abort code of the robot package (move-robot/sources),
 * with the plain sentence a tool answers when the contract refuses a call.
 *
 * One place. test-server-logic.mjs reads every `const E…: u64 = N;` in
 * move-robot/sources and fails if a code is missing here, named differently,
 * declared in a module this map does not list, or listed here without being
 * declared there.
 */

export const ROBOT_ABORT_CODES = {
  1: { name: "EWrongVersion", modules: ["config"], sentence: "The registry's configuration is not at the version of the package this server calls: the robot package was upgraded and this server's deployment file names another version. Update the deployment file to the package the council published last." },
  2: { name: "ENotAdmin", modules: ["config"], sentence: "Only the council (the registry's admin address) can do this." },
  3: { name: "ENotPendingAdmin", modules: ["config"], sentence: "Only the address proposed as the next admin can accept the admin role." },
  4: { name: "ENoPendingHandover", modules: ["config", "party"], sentence: "No hand-over of control is pending, so there is nothing to accept or cancel." },
  5: { name: "EAlreadyMigrated", modules: ["config"], sentence: "The configuration is already at this package's version." },
  6: { name: "EFeeTooHigh", modules: ["config"], sentence: "A fee above 1 SUI is not allowed." },
  10: { name: "ENotController", modules: ["party"], sentence: "This server's key does not control the party record named in the call. Only the address that controls a party record can act for it." },
  11: { name: "ENotPendingController", modules: ["party"], sentence: "Only the address proposed as this party record's next controller can accept control of it." },
  20: { name: "ENotMakerOfModel", modules: ["unit"], sentence: "Only the maker of this model can do this; the party named is not the model's maker." },
  21: { name: "ENotCustodian", modules: ["unit"], sentence: "Only this unit's custodian can do this: its current operator, or its maker while no operator holds it." },
  22: { name: "ENotNominatedOperator", modules: ["unit"], sentence: "Only the party nominated as this unit's next operator can accept." },
  23: { name: "ENoNomination", modules: ["unit"], sentence: "No operator nomination is pending for this unit." },
  24: { name: "ENotRobotKey", modules: ["unit"], sentence: "Only the robot's own key, as currently set on this unit, can sign this. The key was never set, was revoked, or is not the key this server holds (a change of operator revokes it)." },
  25: { name: "EDecommissioned", modules: ["unit", "unit_records"], sentence: "This unit is decommissioned; this can no longer be recorded on it." },
  26: { name: "ESerialTaken", modules: ["party"], sentence: "This maker already registered a unit with this serial number." },
  27: { name: "EBadHash", modules: ["config"], sentence: "A hash must be exactly 32 bytes (64 hex characters)." },
  28: { name: "EEmptyText", modules: ["config"], sentence: "A required text is empty." },
  29: { name: "EWrongRecords", modules: ["unit_records"], sentence: "The record list given does not belong to this unit." },
  30: { name: "EWrongModel", modules: ["unit"], sentence: "The model given is not this unit's model, or the unit has no model." },
  31: { name: "ENotIssuer", modules: ["unit_records"], sentence: "Only the party that issued this certification or permit can revoke it." },
  32: { name: "EAlreadyRevoked", modules: ["unit_records"], sentence: "This certification or permit is already revoked." },
  33: { name: "EFeeTooLow", modules: ["unit_records"], sentence: "The payment holds less than the current fee." },
  34: { name: "ENotCurrentOperator", modules: ["unit"], sentence: "Only this unit's current operator can do this." },
  35: { name: "ETextTooLong", modules: ["config"], sentence: "A text is longer than 280 bytes." },
  36: { name: "EInvalidStatus", modules: ["unit"], sentence: "The status must be active or paused." },
  37: { name: "ENotMakerOrOperator", modules: ["unit_records"], sentence: "Only this unit's maker or its current operator can answer a record on it." },
  38: { name: "ENoSuchEntry", modules: ["unit_records"], sentence: "This unit has no record at that index." },
  39: { name: "EReleaseExists", modules: ["unit"], sentence: "This firmware hash is already a release of this model." },
  40: { name: "EInvalidWindow", modules: ["unit_records"], sentence: "The validity dates are impossible: the end is not after the start, or it is already past." },
  41: { name: "EEvidenceIncomplete", modules: ["config"], sentence: "A link and its hash go together: give both, or neither." },
  42: { name: "ENominatingCustodian", modules: ["unit"], sentence: "The custodian cannot nominate itself as the next operator." },
  43: { name: "EModelRequired", modules: ["unit"], sentence: "This unit belongs to a model, so the call must name the model (or the unit has none and the call named one)." },
  44: { name: "ENoRobotKey", modules: ["unit"], sentence: "This unit has no robot key to revoke." },
  45: { name: "EFeeAboveMaximum", modules: ["unit_records"], sentence: "The fee rose above the most you agreed to pay while the transaction was on its way, so the contract refused it. No fee was taken. If this came back from the simulation before signing, nothing was paid; if it came back after sending, the gas was paid." },
  46: { name: "ENotThisPackage", modules: ["config"], sentence: "That upgrade key is not this package's, or it was already used for an upgrade." },
  47: { name: "EUpgradeCapNotDeposited", modules: ["config"], sentence: "The registry is not open yet: the council has not finished setting it up (its upgrade key is not deposited). No write can succeed until it is." },
  48: { name: "EUpgradeCapAlreadyDeposited", modules: ["config"], sentence: "The upgrade key is already deposited." },
};

export const ROBOT_MODULES = new Set(["config", "party", "unit", "unit_records", "registration"]);

/**
 * Turns an execution error from the SDK ({ $kind: 'MoveAbort', MoveAbort:
 * { abortCode, location: { module, functionName } } } or another kind) into
 * { reason, abort } with a plain sentence. `isRobotPackage(packageId)` says
 * whether the aborting module belongs to the robot package.
 */
export function explainExecutionError(executionError, isRobotPackage = () => true) {
  if (executionError?.$kind === "MoveAbort") {
    const abortCode = Number(executionError.MoveAbort?.abortCode);
    const location = executionError.MoveAbort?.location ?? {};
    const moduleName = location.module ?? null;
    const abort = { module: moduleName, function: location.functionName ?? null, code: abortCode };
    const known = ROBOT_ABORT_CODES[abortCode];
    if (known && ROBOT_MODULES.has(moduleName) && isRobotPackage(location.package)) {
      return { reason: known.sentence, abort: { ...abort, name: known.name } };
    }
    if (moduleName === "balance" || moduleName === "coin") {
      return { reason: "The signer's SUI balance is too small for this payment.", abort, paymentShortfall: true };
    }
    return { reason: `The transaction stopped in ${moduleName ?? "an unknown module"}::${location.functionName ?? "?"} with code ${abortCode}, which is not one of the robot package's own refusals.`, abort };
  }
  const kind = executionError?.$kind ?? "unknown";
  if (/InsufficientGas/i.test(kind) || /InsufficientGas/i.test(executionError?.message ?? "")) {
    return { reason: "The gas budget ran out before the call finished.", abort: null };
  }
  if (/InsufficientCoinBalance|insufficient.*balance/i.test(`${kind} ${executionError?.message ?? ""}`)) {
    return { reason: "The signer's SUI balance is too small for this payment.", abort: null, paymentShortfall: true };
  }
  return { reason: `The transaction failed before the contract could decide (${kind}${executionError?.message ? `: ${executionError.message}` : ""}).`, abort: null };
}

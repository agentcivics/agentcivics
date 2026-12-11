/// Models and units.
///
/// A unit's record is a shared object, so every party can pass it to a
/// transaction; who may change what is decided by the checks below, never
/// by who owns the object. The fixed fields are written once, in `new`, and
/// no function in this package writes them afterwards.
///
/// The custodian of a unit is its current operator, or its maker while no
/// operator holds it. The robot's own key may record declined actions and
/// report firmware, and nothing else.
module robot_registry::unit;

use robot_registry::config::{Self, Config};
use robot_registry::party::{Self, Party};
use std::string::String;
use sui::event;
use sui::table::{Self, Table};

const STATUS_ACTIVE: u8 = 0;
const STATUS_PAUSED: u8 = 1;

// Why the robot's own key changed (`RobotKeyEntry.cause`).
/// The custodian set or rotated the key.
const KEY_SET_BY_CUSTODIAN: u8 = 0;
/// The custodian revoked the key.
const KEY_REVOKED_BY_CUSTODIAN: u8 = 1;
/// A new operator accepted the unit; the previous custodian's key ends.
const KEY_REVOKED_ON_NEW_OPERATOR: u8 = 2;
/// The operator stepped down; its key ends as custody returns to the maker.
const KEY_REVOKED_ON_STEP_DOWN: u8 = 3;
/// The unit was decommissioned.
const KEY_REVOKED_ON_DECOMMISSION: u8 = 4;

const ENotMakerOfModel: u64 = 20;
const ENotCustodian: u64 = 21;
const ENotNominatedOperator: u64 = 22;
const ENoNomination: u64 = 23;
const ENotRobotKey: u64 = 24;
const EDecommissioned: u64 = 25;
const EWrongModel: u64 = 30;
const ENotCurrentOperator: u64 = 34;
const EInvalidStatus: u64 = 36;
const EReleaseExists: u64 = 39;
const ENominatingCustodian: u64 = 42;
const EModelRequired: u64 = 43;
const ENoRobotKey: u64 = 44;

/// A product line. Shared. Only its maker registers units under it and
/// publishes its firmware releases.
public struct Model has key {
    id: UID,
    maker: ID,
    registered_by: address,
    name: String,
    model_code: String,
    details_uri: String,
    details_hash: vector<u8>,
    registered_at: u64,
    /// Units of this model, in registration order.
    units: Table<u64, ID>,
    /// firmware hash -> release. A release cannot be changed or removed.
    firmware_releases: Table<vector<u8>, FirmwareRelease>,
    /// Release hashes in publication order, so a reader can page through them.
    release_order: Table<u64, vector<u8>>,
}

public struct FirmwareRelease has copy, drop, store {
    firmware_hash: vector<u8>,
    version_label: String,
    notes_uri: String,
    signed_by: address,
    published_at: u64,
}

public struct OperatorTerm has copy, drop, store {
    operator: ID,
    /// The custodian that named this operator.
    named_by: ID,
    /// The key that accepted on the operator's behalf.
    accepted_by: address,
    started_at: u64,
    /// 0 while the term is current.
    ended_at: u64,
}

public struct FirmwareEntry has copy, drop, store {
    firmware_hash: vector<u8>,
    version_label: String,
    signed_by: address,
    signed_by_robot_key: bool,
    /// Whether the hash was a firmware release of the unit's model when the
    /// entry was written. Always false for a unit without a model.
    matches_model_release: bool,
    recorded_at: u64,
}

public struct RobotKeyEntry has copy, drop, store {
    /// none = revoked
    robot_key: Option<address>,
    /// The custodian's claim about where the key lives (for example a link
    /// to the chip vendor's attestation and its hash). Not checked here.
    evidence_uri: String,
    evidence_hash: vector<u8>,
    set_by: ID,
    /// One of the KEY_* causes.
    cause: u8,
    signed_by: address,
    recorded_at: u64,
}

public struct DeclinedAction has copy, drop, store {
    action: String,
    reason: String,
    context_hash: vector<u8>,
    signed_by: address,
    recorded_at: u64,
}

/// The identity record of one robot.
public struct Unit has key {
    id: UID,
    // ── fixed at registration ──
    maker: ID,
    registered_by: address,
    model: Option<ID>,
    serial_number: String,
    shipped_firmware_hash: vector<u8>,
    shipped_firmware_version: String,
    details_uri: String,
    details_hash: vector<u8>,
    registered_at: u64,
    /// The `UnitRecords` object that holds what others attach to this unit.
    records: ID,
    // ── changeable, each change kept below or in events ──
    status: u8,
    operator: Option<ID>,
    nominated_operator: Option<ID>,
    robot_key: Option<address>,
    current_firmware_hash: vector<u8>,
    decommissioned: bool,
    decommissioned_at: u64,
    decommissioned_by: Option<ID>,
    decommission_reason: String,
    // ── append-only histories ──
    operator_history: Table<u64, OperatorTerm>,
    firmware_history: Table<u64, FirmwareEntry>,
    robot_key_history: Table<u64, RobotKeyEntry>,
    /// Kept on the unit, not on the record list that outsiders write, so
    /// that nobody outside the unit can congest the robot's own writes.
    declined_actions: Table<u64, DeclinedAction>,
}

// ───────────────────────── events ─────────────────────────

public struct ModelRegistered has copy, drop {
    model: ID,
    maker: ID,
    signed_by: address,
    name: String,
    model_code: String,
    at: u64,
}

public struct FirmwareReleasePublished has copy, drop {
    model: ID,
    maker: ID,
    signed_by: address,
    firmware_hash: vector<u8>,
    version_label: String,
    at: u64,
}

public struct UnitRegistered has copy, drop {
    unit: ID,
    records: ID,
    maker: ID,
    model: Option<ID>,
    serial_number: String,
    shipped_firmware_hash: vector<u8>,
    signed_by: address,
    at: u64,
}

public struct OperatorNominated has copy, drop {
    unit: ID,
    nominated_operator: ID,
    custodian: ID,
    signed_by: address,
    at: u64,
}

public struct NominationCancelled has copy, drop {
    unit: ID,
    cancelled_operator: ID,
    custodian: ID,
    signed_by: address,
    at: u64,
}

public struct OperatorAccepted has copy, drop {
    unit: ID,
    operator: ID,
    previous_operator: Option<ID>,
    named_by: ID,
    signed_by: address,
    at: u64,
}

public struct OperatorReleased has copy, drop {
    unit: ID,
    operator: ID,
    signed_by: address,
    at: u64,
}

public struct StatusChanged has copy, drop {
    unit: ID,
    custodian: ID,
    status: u8,
    signed_by: address,
    at: u64,
}

public struct RobotKeyChanged has copy, drop {
    unit: ID,
    /// The party whose key signed: the custodian, or on a hand-over the
    /// accepting or departing operator.
    custodian: ID,
    robot_key: Option<address>,
    evidence_uri: String,
    evidence_hash: vector<u8>,
    cause: u8,
    signed_by: address,
    at: u64,
}

public struct FirmwareRecorded has copy, drop {
    unit: ID,
    entry_index: u64,
    firmware_hash: vector<u8>,
    version_label: String,
    /// The custodian party, or none when the robot's own key signed.
    custodian: Option<ID>,
    signed_by: address,
    signed_by_robot_key: bool,
    matches_model_release: bool,
    at: u64,
}

public struct ActionDeclined has copy, drop {
    unit: ID,
    entry_index: u64,
    action: String,
    signed_by: address,
    at: u64,
}

public struct UnitDecommissioned has copy, drop {
    unit: ID,
    custodian: ID,
    reason: String,
    signed_by: address,
    at: u64,
}

// ───────────────────────── models ─────────────────────────

/// The maker registers a product line.
public fun register_model(
    config: &Config,
    maker: &mut Party,
    name: String,
    model_code: String,
    details_uri: String,
    details_hash: vector<u8>,
    ctx: &mut TxContext,
): ID {
    config::assert_current_version(config);
    party::assert_controller(maker, ctx);
    config::assert_text(&name);
    config::assert_text(&model_code);
    config::assert_link_with_hash(&details_uri, &details_hash);
    let now = config::now();
    let model = Model {
        id: object::new(ctx),
        maker: object::id(maker),
        registered_by: ctx.sender(),
        name,
        model_code,
        details_uri,
        details_hash,
        registered_at: now,
        units: table::new(ctx),
        firmware_releases: table::new(ctx),
        release_order: table::new(ctx),
    };
    let model_id = object::id(&model);
    party::add_model(maker, model_id);
    event::emit(ModelRegistered {
        model: model_id,
        maker: object::id(maker),
        signed_by: ctx.sender(),
        name,
        model_code,
        at: now,
    });
    transfer::share_object(model);
    model_id
}

/// The model's maker publishes a firmware release. A release cannot be
/// changed or withdrawn, and a hash can be published only once per model.
public fun publish_firmware_release(
    config: &Config,
    maker: &Party,
    model: &mut Model,
    firmware_hash: vector<u8>,
    version_label: String,
    notes_uri: String,
    ctx: &TxContext,
) {
    config::assert_current_version(config);
    party::assert_controller(maker, ctx);
    assert!(model.maker == object::id(maker), ENotMakerOfModel);
    config::assert_hash(&firmware_hash);
    config::assert_text(&version_label);
    config::assert_optional_text(&notes_uri);
    assert!(!model.firmware_releases.contains(firmware_hash), EReleaseExists);
    let now = config::now();
    model.firmware_releases.add(firmware_hash, FirmwareRelease {
        firmware_hash,
        version_label,
        notes_uri,
        signed_by: ctx.sender(),
        published_at: now,
    });
    let release_index = model.release_order.length();
    model.release_order.add(release_index, firmware_hash);
    event::emit(FirmwareReleasePublished {
        model: object::id(model),
        maker: model.maker,
        signed_by: ctx.sender(),
        firmware_hash,
        version_label,
        at: now,
    });
}

// ───────────────────────── registration (called by `registration`) ─────────────────────────

/// Builds a unit for `registration`, which shares it with its record list.
/// Every check on the maker and the fixed fields happens here; the caller
/// has already checked that the maker made the model, if there is one.
public(package) fun new(
    config: &Config,
    maker: &mut Party,
    model: Option<ID>,
    shipped_matches_model_release: bool,
    serial_number: String,
    shipped_firmware_hash: vector<u8>,
    shipped_firmware_version: String,
    details_uri: String,
    details_hash: vector<u8>,
    records: ID,
    ctx: &mut TxContext,
): Unit {
    config::assert_current_version(config);
    party::assert_controller(maker, ctx);
    config::assert_text(&serial_number);
    config::assert_hash(&shipped_firmware_hash);
    config::assert_text(&shipped_firmware_version);
    config::assert_link_with_hash(&details_uri, &details_hash);
    party::assert_serial_free(maker, &serial_number);
    let now = config::now();
    let mut firmware_history = table::new(ctx);
    firmware_history.add(0, FirmwareEntry {
        firmware_hash: shipped_firmware_hash,
        version_label: shipped_firmware_version,
        signed_by: ctx.sender(),
        signed_by_robot_key: false,
        matches_model_release: shipped_matches_model_release,
        recorded_at: now,
    });
    let unit = Unit {
        id: object::new(ctx),
        maker: object::id(maker),
        registered_by: ctx.sender(),
        model,
        serial_number,
        shipped_firmware_hash,
        shipped_firmware_version,
        details_uri,
        details_hash,
        registered_at: now,
        records,
        status: STATUS_ACTIVE,
        operator: option::none(),
        nominated_operator: option::none(),
        robot_key: option::none(),
        current_firmware_hash: shipped_firmware_hash,
        decommissioned: false,
        decommissioned_at: 0,
        decommissioned_by: option::none(),
        decommission_reason: b"".to_string(),
        operator_history: table::new(ctx),
        firmware_history,
        robot_key_history: table::new(ctx),
        declined_actions: table::new(ctx),
    };
    let unit_id = object::id(&unit);
    party::add_unit(maker, serial_number, unit_id);
    event::emit(UnitRegistered {
        unit: unit_id,
        records,
        maker: object::id(maker),
        model,
        serial_number,
        shipped_firmware_hash,
        signed_by: ctx.sender(),
        at: now,
    });
    unit
}

public(package) fun share(unit: Unit) {
    transfer::share_object(unit);
}

public(package) fun assert_maker_of_model(model: &Model, maker: &Party) {
    assert!(model.maker == object::id(maker), ENotMakerOfModel);
}

public(package) fun add_unit_to_model(model: &mut Model, unit_id: ID) {
    let unit_index = model.units.length();
    model.units.add(unit_index, unit_id);
}

// ───────────────────────── custody ─────────────────────────

/// The custodian names the next operator. Replaces an earlier nomination.
public fun nominate_operator(
    config: &Config,
    custodian: &Party,
    unit: &mut Unit,
    nominee: &Party,
    ctx: &TxContext,
) {
    config::assert_current_version(config);
    assert!(!unit.decommissioned, EDecommissioned);
    assert_custodian(unit, custodian, ctx);
    assert!(object::id(nominee) != object::id(custodian), ENominatingCustodian);
    unit.nominated_operator = option::some(object::id(nominee));
    event::emit(OperatorNominated {
        unit: object::id(unit),
        nominated_operator: object::id(nominee),
        custodian: object::id(custodian),
        signed_by: ctx.sender(),
        at: config::now(),
    });
}

/// The custodian withdraws a nomination that was not accepted yet.
public fun cancel_nomination(config: &Config, custodian: &Party, unit: &mut Unit, ctx: &TxContext) {
    config::assert_current_version(config);
    assert!(!unit.decommissioned, EDecommissioned);
    assert_custodian(unit, custodian, ctx);
    assert!(unit.nominated_operator.is_some(), ENoNomination);
    let cancelled_operator = unit.nominated_operator.extract();
    event::emit(NominationCancelled {
        unit: object::id(unit),
        cancelled_operator,
        custodian: object::id(custodian),
        signed_by: ctx.sender(),
        at: config::now(),
    });
}

/// The named operator accepts with its own key. The previous operator's term
/// ends, and it loses every right over the unit, in the same transaction.
/// The robot's own key, if set, is revoked too: the new operator sets it
/// again with `set_robot_key`, in the same transaction if it keeps the key.
public fun accept_operator(config: &Config, operator: &Party, unit: &mut Unit, ctx: &TxContext) {
    config::assert_current_version(config);
    assert!(!unit.decommissioned, EDecommissioned);
    party::assert_controller(operator, ctx);
    assert!(unit.nominated_operator.is_some(), ENoNomination);
    let operator_id = object::id(operator);
    assert!(*unit.nominated_operator.borrow() == operator_id, ENotNominatedOperator);
    let now = config::now();
    let previous_operator = unit.operator;
    let named_by = custodian_id(unit);
    end_current_term(unit, now);
    let term_index = unit.operator_history.length();
    unit.operator_history.add(term_index, OperatorTerm {
        operator: operator_id,
        named_by,
        accepted_by: ctx.sender(),
        started_at: now,
        ended_at: 0,
    });
    unit.operator = option::some(operator_id);
    unit.nominated_operator = option::none();
    revoke_key_on_handover(unit, operator_id, KEY_REVOKED_ON_NEW_OPERATOR, now, ctx);
    event::emit(OperatorAccepted {
        unit: object::id(unit),
        operator: operator_id,
        previous_operator,
        named_by,
        signed_by: ctx.sender(),
        at: now,
    });
}

/// The current operator steps down; custody returns to the maker. Only the
/// current operator can do this: the maker cannot take a unit back. The
/// robot's own key, if set, is revoked, so the departing operator's key does
/// not stay valid under the maker.
public fun release_operator(config: &Config, operator: &Party, unit: &mut Unit, ctx: &TxContext) {
    config::assert_current_version(config);
    assert!(!unit.decommissioned, EDecommissioned);
    party::assert_controller(operator, ctx);
    let operator_id = object::id(operator);
    assert!(unit.operator.is_some() && *unit.operator.borrow() == operator_id, ENotCurrentOperator);
    let now = config::now();
    end_current_term(unit, now);
    unit.operator = option::none();
    unit.nominated_operator = option::none();
    revoke_key_on_handover(unit, operator_id, KEY_REVOKED_ON_STEP_DOWN, now, ctx);
    event::emit(OperatorReleased { unit: object::id(unit), operator: operator_id, signed_by: ctx.sender(), at: now });
}

public fun set_status(config: &Config, custodian: &Party, unit: &mut Unit, status: u8, ctx: &TxContext) {
    config::assert_current_version(config);
    assert!(!unit.decommissioned, EDecommissioned);
    assert_custodian(unit, custodian, ctx);
    assert!(status == STATUS_ACTIVE || status == STATUS_PAUSED, EInvalidStatus);
    unit.status = status;
    event::emit(StatusChanged {
        unit: object::id(unit),
        custodian: object::id(custodian),
        status,
        signed_by: ctx.sender(),
        at: config::now(),
    });
}

/// The custodian sets or rotates the robot's own key. It may attach a link
/// and hash of evidence about the key (for example a hardware attestation);
/// the contract stores that claim and does not check it.
public fun set_robot_key(
    config: &Config,
    custodian: &Party,
    unit: &mut Unit,
    robot_key: address,
    evidence_uri: String,
    evidence_hash: vector<u8>,
    ctx: &TxContext,
) {
    config::assert_current_version(config);
    assert!(!unit.decommissioned, EDecommissioned);
    assert_custodian(unit, custodian, ctx);
    config::assert_link_with_hash(&evidence_uri, &evidence_hash);
    write_robot_key(
        unit,
        option::some(robot_key),
        evidence_uri,
        evidence_hash,
        object::id(custodian),
        KEY_SET_BY_CUSTODIAN,
        config::now(),
        ctx,
    );
}

public fun revoke_robot_key(config: &Config, custodian: &Party, unit: &mut Unit, ctx: &TxContext) {
    config::assert_current_version(config);
    assert!(!unit.decommissioned, EDecommissioned);
    assert_custodian(unit, custodian, ctx);
    assert!(unit.robot_key.is_some(), ENoRobotKey);
    write_robot_key(
        unit,
        option::none(),
        b"".to_string(),
        vector[],
        object::id(custodian),
        KEY_REVOKED_BY_CUSTODIAN,
        config::now(),
        ctx,
    );
}

/// The custodian records later firmware for a unit without a model.
public fun record_firmware(
    config: &Config,
    custodian: &Party,
    unit: &mut Unit,
    firmware_hash: vector<u8>,
    version_label: String,
    ctx: &TxContext,
) {
    config::assert_current_version(config);
    assert!(!unit.decommissioned, EDecommissioned);
    assert_custodian(unit, custodian, ctx);
    assert!(unit.model.is_none(), EModelRequired);
    append_firmware(unit, firmware_hash, version_label, option::some(object::id(custodian)), false, false, ctx);
}

/// The custodian records later firmware for a unit of a model. The entry
/// says whether the hash is one of the model's published releases.
public fun record_firmware_of_model(
    config: &Config,
    custodian: &Party,
    unit: &mut Unit,
    model: &Model,
    firmware_hash: vector<u8>,
    version_label: String,
    ctx: &TxContext,
) {
    config::assert_current_version(config);
    assert!(!unit.decommissioned, EDecommissioned);
    assert_custodian(unit, custodian, ctx);
    assert_model_of_unit(unit, model);
    let matches_release = model.firmware_releases.contains(firmware_hash);
    append_firmware(
        unit,
        firmware_hash,
        version_label,
        option::some(object::id(custodian)),
        false,
        matches_release,
        ctx,
    );
}

/// The robot's own key reports the firmware it runs, for a unit without a model.
public fun report_firmware(
    config: &Config,
    unit: &mut Unit,
    firmware_hash: vector<u8>,
    version_label: String,
    ctx: &TxContext,
) {
    config::assert_current_version(config);
    assert!(!unit.decommissioned, EDecommissioned);
    assert_robot_key(unit, ctx);
    assert!(unit.model.is_none(), EModelRequired);
    append_firmware(unit, firmware_hash, version_label, option::none(), true, false, ctx);
}

/// The robot's own key reports the firmware it runs, for a unit of a model.
public fun report_firmware_of_model(
    config: &Config,
    unit: &mut Unit,
    model: &Model,
    firmware_hash: vector<u8>,
    version_label: String,
    ctx: &TxContext,
) {
    config::assert_current_version(config);
    assert!(!unit.decommissioned, EDecommissioned);
    assert_robot_key(unit, ctx);
    assert_model_of_unit(unit, model);
    let matches_release = model.firmware_releases.contains(firmware_hash);
    append_firmware(unit, firmware_hash, version_label, option::none(), true, matches_release, ctx);
}

/// The robot's own key records an action it declined. Nobody else can.
public fun record_declined_action(
    config: &Config,
    unit: &mut Unit,
    action: String,
    reason: String,
    context_hash: vector<u8>,
    ctx: &TxContext,
) {
    config::assert_current_version(config);
    assert!(!unit.decommissioned, EDecommissioned);
    assert_robot_key(unit, ctx);
    config::assert_text(&action);
    config::assert_text(&reason);
    config::assert_optional_hash(&context_hash);
    let now = config::now();
    let entry_index = unit.declined_actions.length();
    unit.declined_actions.add(entry_index, DeclinedAction {
        action,
        reason,
        context_hash,
        signed_by: ctx.sender(),
        recorded_at: now,
    });
    event::emit(ActionDeclined { unit: object::id(unit), entry_index, action, signed_by: ctx.sender(), at: now });
}

/// The custodian decommissions the unit, once and permanently. The robot's
/// own key is revoked in the same transaction.
public fun decommission(
    config: &Config,
    custodian: &Party,
    unit: &mut Unit,
    reason: String,
    ctx: &TxContext,
) {
    config::assert_current_version(config);
    assert!(!unit.decommissioned, EDecommissioned);
    assert_custodian(unit, custodian, ctx);
    config::assert_text(&reason);
    let now = config::now();
    let custodian_party_id = object::id(custodian);
    unit.decommissioned = true;
    unit.decommissioned_at = now;
    unit.decommissioned_by = option::some(custodian_party_id);
    unit.decommission_reason = reason;
    unit.nominated_operator = option::none();
    if (unit.robot_key.is_some()) {
        write_robot_key(
            unit,
            option::none(),
            b"".to_string(),
            vector[],
            custodian_party_id,
            KEY_REVOKED_ON_DECOMMISSION,
            now,
            ctx,
        );
    };
    event::emit(UnitDecommissioned {
        unit: object::id(unit),
        custodian: custodian_party_id,
        reason,
        signed_by: ctx.sender(),
        at: now,
    });
}

// ───────────────────────── internal ─────────────────────────

/// The custodian is the current operator, or the maker while there is none.
fun custodian_id(unit: &Unit): ID {
    if (unit.operator.is_some()) *unit.operator.borrow() else unit.maker
}

fun assert_custodian(unit: &Unit, custodian: &Party, ctx: &TxContext) {
    party::assert_controller(custodian, ctx);
    assert!(object::id(custodian) == custodian_id(unit), ENotCustodian);
}

fun assert_robot_key(unit: &Unit, ctx: &TxContext) {
    assert!(unit.robot_key.is_some() && *unit.robot_key.borrow() == ctx.sender(), ENotRobotKey);
}

fun assert_model_of_unit(unit: &Unit, model: &Model) {
    assert!(unit.model.is_some() && *unit.model.borrow() == object::id(model), EWrongModel);
}

fun end_current_term(unit: &mut Unit, now: u64) {
    if (unit.operator.is_some()) {
        let last_index = unit.operator_history.length() - 1;
        let term = &mut unit.operator_history[last_index];
        term.ended_at = now;
    };
}

fun write_robot_key(
    unit: &mut Unit,
    robot_key: Option<address>,
    evidence_uri: String,
    evidence_hash: vector<u8>,
    set_by: ID,
    cause: u8,
    now: u64,
    ctx: &TxContext,
) {
    unit.robot_key = robot_key;
    let entry_index = unit.robot_key_history.length();
    unit.robot_key_history.add(entry_index, RobotKeyEntry {
        robot_key,
        evidence_uri,
        evidence_hash,
        set_by,
        cause,
        signed_by: ctx.sender(),
        recorded_at: now,
    });
    event::emit(RobotKeyChanged {
        unit: object::id(unit),
        custodian: set_by,
        robot_key,
        evidence_uri,
        evidence_hash,
        cause,
        signed_by: ctx.sender(),
        at: now,
    });
}

/// A key set under one custodian must not outlive its custody: whoever
/// held it could otherwise keep signing "as the robot" after a hand-over.
fun revoke_key_on_handover(unit: &mut Unit, signing_party: ID, cause: u8, now: u64, ctx: &TxContext) {
    if (unit.robot_key.is_some()) {
        write_robot_key(unit, option::none(), b"".to_string(), vector[], signing_party, cause, now, ctx);
    };
}

fun append_firmware(
    unit: &mut Unit,
    firmware_hash: vector<u8>,
    version_label: String,
    custodian: Option<ID>,
    signed_by_robot_key: bool,
    matches_model_release: bool,
    ctx: &TxContext,
) {
    config::assert_hash(&firmware_hash);
    config::assert_text(&version_label);
    let now = config::now();
    let entry_index = unit.firmware_history.length();
    unit.firmware_history.add(entry_index, FirmwareEntry {
        firmware_hash,
        version_label,
        signed_by: ctx.sender(),
        signed_by_robot_key,
        matches_model_release,
        recorded_at: now,
    });
    unit.current_firmware_hash = firmware_hash;
    event::emit(FirmwareRecorded {
        unit: object::id(unit),
        entry_index,
        firmware_hash,
        version_label,
        custodian,
        signed_by: ctx.sender(),
        signed_by_robot_key,
        matches_model_release,
        at: now,
    });
}

// ───────────────────────── reads ─────────────────────────

public fun model_maker(model: &Model): ID { model.maker }

public fun model_name(model: &Model): String { model.name }

public fun model_code(model: &Model): String { model.model_code }

public fun model_unit_count(model: &Model): u64 { model.units.length() }

public fun model_unit_at(model: &Model, index: u64): ID { model.units[index] }

public fun model_release_count(model: &Model): u64 { model.release_order.length() }

public fun model_has_release(model: &Model, firmware_hash: vector<u8>): bool {
    model.firmware_releases.contains(firmware_hash)
}

public fun maker(unit: &Unit): ID { unit.maker }

public fun registered_by(unit: &Unit): address { unit.registered_by }

public fun model(unit: &Unit): Option<ID> { unit.model }

public fun serial_number(unit: &Unit): String { unit.serial_number }

public fun shipped_firmware_hash(unit: &Unit): vector<u8> { unit.shipped_firmware_hash }

public fun shipped_firmware_version(unit: &Unit): String { unit.shipped_firmware_version }

public fun registered_at(unit: &Unit): u64 { unit.registered_at }

public fun records(unit: &Unit): ID { unit.records }

public fun status(unit: &Unit): u8 { unit.status }

public fun operator(unit: &Unit): Option<ID> { unit.operator }

public fun nominated_operator(unit: &Unit): Option<ID> { unit.nominated_operator }

public fun custodian(unit: &Unit): ID { custodian_id(unit) }

public fun robot_key(unit: &Unit): Option<address> { unit.robot_key }

public fun current_firmware_hash(unit: &Unit): vector<u8> { unit.current_firmware_hash }

public fun is_decommissioned(unit: &Unit): bool { unit.decommissioned }

public fun decommission_reason(unit: &Unit): String { unit.decommission_reason }

public fun operator_term_count(unit: &Unit): u64 { unit.operator_history.length() }

/// (operator, named_by, started_at, ended_at)
public fun operator_term_at(unit: &Unit, index: u64): (ID, ID, u64, u64) {
    let term = &unit.operator_history[index];
    (term.operator, term.named_by, term.started_at, term.ended_at)
}

public fun firmware_entry_count(unit: &Unit): u64 { unit.firmware_history.length() }

/// (firmware_hash, signed_by, signed_by_robot_key, matches_model_release)
public fun firmware_entry_at(unit: &Unit, index: u64): (vector<u8>, address, bool, bool) {
    let entry = &unit.firmware_history[index];
    (entry.firmware_hash, entry.signed_by, entry.signed_by_robot_key, entry.matches_model_release)
}

public fun robot_key_entry_count(unit: &Unit): u64 { unit.robot_key_history.length() }

public fun robot_key_entry_at(unit: &Unit, entry_index: u64): (Option<address>, ID, u8, address) {
    let entry = &unit.robot_key_history[entry_index];
    (entry.robot_key, entry.set_by, entry.cause, entry.signed_by)
}

public fun key_set_by_custodian(): u8 { KEY_SET_BY_CUSTODIAN }

public fun key_revoked_by_custodian(): u8 { KEY_REVOKED_BY_CUSTODIAN }

public fun key_revoked_on_new_operator(): u8 { KEY_REVOKED_ON_NEW_OPERATOR }

public fun key_revoked_on_step_down(): u8 { KEY_REVOKED_ON_STEP_DOWN }

public fun key_revoked_on_decommission(): u8 { KEY_REVOKED_ON_DECOMMISSION }

public fun declined_action_count(unit: &Unit): u64 { unit.declined_actions.length() }

public fun declined_action_signer(unit: &Unit, index: u64): address { unit.declined_actions[index].signed_by }

public fun status_active(): u8 { STATUS_ACTIVE }

public fun status_paused(): u8 { STATUS_PAUSED }

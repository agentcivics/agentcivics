/// Configuration of the robot registry: the version guard, the council's
/// address (the admin), and the fees for certifications and permits.
///
/// The package is meant to be published from the council's multisig
/// address, so `init` makes that address the admin from the first
/// transaction. Fees are sent straight to the admin address: there is no
/// treasury object and no withdraw function.
module robot_registry::config;

use std::string::String;
use sui::clock;
use sui::event;

/// Raised on every upgrade that must lock out older package versions.
/// `migrate` then moves the shared `Config` to this version, and every
/// write through an older package aborts with `EWrongVersion`.
const VERSION: u64 = 1;

/// Upper bound for every stored text field, in bytes.
const MAX_TEXT_BYTES: u64 = 280;
/// Length of every hash the registry stores (SHA-256 or BLAKE2b-256).
const HASH_BYTES: u64 = 32;
/// The council cannot price certifiers out: no fee may exceed 1 SUI.
const MAX_FEE_MIST: u64 = 1_000_000_000;
/// Initial fee for a certification and for a permit: 0.001 SUI.
const INITIAL_FEE_MIST: u64 = 1_000_000;

const FEE_KIND_CERTIFICATION: u8 = 1;
const FEE_KIND_PERMIT: u8 = 2;

const EWrongVersion: u64 = 1;
const ENotAdmin: u64 = 2;
const ENotPendingAdmin: u64 = 3;
const ENoPendingHandover: u64 = 4;
const EAlreadyMigrated: u64 = 5;
const EFeeTooHigh: u64 = 6;
const EBadHash: u64 = 27;
const EEmptyText: u64 = 28;
const ETextTooLong: u64 = 35;
const EEvidenceIncomplete: u64 = 41;

/// The one shared configuration object.
public struct Config has key {
    id: UID,
    /// Package version allowed to write. Raised by `migrate`.
    version: u64,
    /// The council's address (a Sui multisig). Receives the fees.
    admin: address,
    /// Address named in the first step of an admin hand-over.
    pending_admin: Option<address>,
    certification_fee: u64,
    permit_fee: u64,
}

// ───────────────────────── events ─────────────────────────

public struct AdminHandoverProposed has copy, drop {
    config: ID,
    proposed_admin: address,
    signed_by: address,
    at: u64,
}

public struct AdminHandoverCancelled has copy, drop {
    config: ID,
    cancelled_admin: address,
    signed_by: address,
    at: u64,
}

public struct AdminHandoverAccepted has copy, drop {
    config: ID,
    previous_admin: address,
    /// The new admin, which signed the acceptance.
    signed_by: address,
    at: u64,
}

public struct FeeChanged has copy, drop {
    config: ID,
    /// 1 = certification, 2 = permit
    fee_kind: u8,
    previous_fee: u64,
    new_fee: u64,
    signed_by: address,
    at: u64,
}

public struct VersionMigrated has copy, drop {
    config: ID,
    previous_version: u64,
    new_version: u64,
    signed_by: address,
    at: u64,
}

// ───────────────────────── set-up ─────────────────────────

fun init(ctx: &mut TxContext) {
    transfer::share_object(Config {
        id: object::new(ctx),
        version: VERSION,
        admin: ctx.sender(),
        pending_admin: option::none(),
        certification_fee: INITIAL_FEE_MIST,
        permit_fee: INITIAL_FEE_MIST,
    });
}

// ───────────────────────── admin ─────────────────────────

/// First step of an admin hand-over. Replaces any earlier proposal.
public fun propose_admin(config: &mut Config, proposed_admin: address, ctx: &TxContext) {
    assert_current_version(config);
    assert_admin(config, ctx);
    config.pending_admin = option::some(proposed_admin);
    event::emit(AdminHandoverProposed {
        config: object::id(config),
        proposed_admin,
        signed_by: ctx.sender(),
        at: now(),
    });
}

/// The admin withdraws a hand-over that was not accepted yet.
public fun cancel_admin_handover(config: &mut Config, ctx: &TxContext) {
    assert_current_version(config);
    assert_admin(config, ctx);
    assert!(config.pending_admin.is_some(), ENoPendingHandover);
    let cancelled_admin = config.pending_admin.extract();
    event::emit(AdminHandoverCancelled {
        config: object::id(config),
        cancelled_admin,
        signed_by: ctx.sender(),
        at: now(),
    });
}

/// Second step: the proposed address accepts with its own signature.
public fun accept_admin(config: &mut Config, ctx: &TxContext) {
    assert_current_version(config);
    assert!(config.pending_admin.is_some(), ENoPendingHandover);
    assert!(*config.pending_admin.borrow() == ctx.sender(), ENotPendingAdmin);
    let previous_admin = config.admin;
    config.admin = ctx.sender();
    config.pending_admin = option::none();
    event::emit(AdminHandoverAccepted {
        config: object::id(config),
        previous_admin,
        signed_by: ctx.sender(),
        at: now(),
    });
}

public fun set_certification_fee(config: &mut Config, fee_mist: u64, ctx: &TxContext) {
    assert_current_version(config);
    assert_admin(config, ctx);
    assert!(fee_mist <= MAX_FEE_MIST, EFeeTooHigh);
    let previous_fee = config.certification_fee;
    config.certification_fee = fee_mist;
    emit_fee_changed(config, FEE_KIND_CERTIFICATION, previous_fee, fee_mist, ctx);
}

public fun set_permit_fee(config: &mut Config, fee_mist: u64, ctx: &TxContext) {
    assert_current_version(config);
    assert_admin(config, ctx);
    assert!(fee_mist <= MAX_FEE_MIST, EFeeTooHigh);
    let previous_fee = config.permit_fee;
    config.permit_fee = fee_mist;
    emit_fee_changed(config, FEE_KIND_PERMIT, previous_fee, fee_mist, ctx);
}

/// After an upgrade, the council moves the config to the new version, which
/// locks every older package version out. An `entry` function, as the Sui
/// documentation recommends, so a later upgrade may change its signature.
entry fun migrate(config: &mut Config, ctx: &TxContext) {
    assert_admin(config, ctx);
    assert!(config.version < VERSION, EAlreadyMigrated);
    let previous_version = config.version;
    config.version = VERSION;
    event::emit(VersionMigrated {
        config: object::id(config),
        previous_version,
        new_version: VERSION,
        signed_by: ctx.sender(),
        at: now(),
    });
}

fun assert_admin(config: &Config, ctx: &TxContext) {
    assert!(ctx.sender() == config.admin, ENotAdmin);
}

fun emit_fee_changed(
    config: &Config,
    fee_kind: u8,
    previous_fee: u64,
    new_fee: u64,
    ctx: &TxContext,
) {
    event::emit(FeeChanged {
        config: object::id(config),
        fee_kind,
        previous_fee,
        new_fee,
        signed_by: ctx.sender(),
        at: now(),
    });
}

// ───────────────────────── reads ─────────────────────────

public fun version(config: &Config): u64 { config.version }

public fun package_version(): u64 { VERSION }

public fun admin(config: &Config): address { config.admin }

public fun pending_admin(config: &Config): Option<address> { config.pending_admin }

public fun certification_fee(config: &Config): u64 { config.certification_fee }

public fun permit_fee(config: &Config): u64 { config.permit_fee }

public fun max_text_bytes(): u64 { MAX_TEXT_BYTES }

// ───────────────────────── package helpers ─────────────────────────

/// The network time, in milliseconds. Read through `clock::borrow`, which
/// the Sui framework recommends over taking a `&Clock` argument.
public(package) fun now(): u64 {
    clock::borrow().timestamp_ms()
}

/// Every function that writes calls this first.
public(package) fun assert_current_version(config: &Config) {
    assert!(config.version == VERSION, EWrongVersion);
}

/// Required text: not empty, at most 280 bytes.
public(package) fun assert_text(text: &String) {
    assert!(!text.is_empty(), EEmptyText);
    assert!(text.length() <= MAX_TEXT_BYTES, ETextTooLong);
}

/// Optional text: may be empty, at most 280 bytes.
public(package) fun assert_optional_text(text: &String) {
    assert!(text.length() <= MAX_TEXT_BYTES, ETextTooLong);
}

/// A required hash: exactly 32 bytes.
public(package) fun assert_hash(hash: &vector<u8>) {
    assert!(hash.length() == HASH_BYTES, EBadHash);
}

/// An optional hash: empty, or exactly 32 bytes.
public(package) fun assert_optional_hash(hash: &vector<u8>) {
    assert!(hash.is_empty() || hash.length() == HASH_BYTES, EBadHash);
}

/// An optional link with the hash of its content: both empty, or a link of
/// at most 280 bytes with a 32-byte hash. A link without a hash could be
/// swapped for other content later; a hash without a link points nowhere.
public(package) fun assert_link_with_hash(link: &String, hash: &vector<u8>) {
    assert_optional_text(link);
    assert_optional_hash(hash);
    assert!(link.is_empty() == hash.is_empty(), EEvidenceIncomplete);
}

// ───────────────────────── tests only ─────────────────────────

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) {
    init(ctx);
}

#[test_only]
/// Pretend the shared config was left on an older version, as it is right
/// after an upgrade and before `migrate`.
public fun set_version_for_testing(config: &mut Config, version: u64) {
    config.version = version;
}

#[test_only]
public fun migrate_for_testing(config: &mut Config, ctx: &TxContext) {
    migrate(config, ctx);
}

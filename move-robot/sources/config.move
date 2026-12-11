/// Configuration of the robot registry: the version guard, the council's
/// address (the admin), the fees for certifications and permits, and the
/// package's `UpgradeCap`.
///
/// The package is published from the council's multisig address, so `init`
/// makes that address the admin. The admin's next transaction deposits the
/// `UpgradeCap` that publishing returned into `Config`
/// (`deposit_upgrade_cap`). From then on only the current admin can
/// authorize an upgrade, so the two-step admin hand-over moves the upgrade
/// right with it, and the cap can never be sent anywhere by itself. No
/// function returns or transfers the cap.
///
/// The deposit cannot happen in the publish transaction itself: a Sui
/// transaction cannot call a package it is publishing, and `init` does not
/// receive the cap. So, until the cap is deposited, every write function of
/// the registry aborts (`EUpgradeCapNotDeposited`), and a reader sees the
/// empty `upgrade_cap` field of `Config`.
///
/// Fees are sent straight to the admin address: there is no treasury object
/// and no withdraw function.
module robot_registry::config;

use std::string::String;
use std::type_name;
use sui::address;
use sui::clock;
use sui::event;
use sui::package::{UpgradeCap, UpgradeTicket, UpgradeReceipt};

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
const ENotThisPackage: u64 = 46;
const EUpgradeCapNotDeposited: u64 = 47;
const EUpgradeCapAlreadyDeposited: u64 = 48;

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
    /// This package's upgrade capability, deposited once by the admin after
    /// publishing. Used only through `authorize_upgrade` and
    /// `commit_upgrade`, by the admin.
    upgrade_cap: Option<UpgradeCap>,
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

/// The admin deposited this package's `UpgradeCap` into `Config`.
public struct UpgradeCapDeposited has copy, drop {
    config: ID,
    upgrade_cap: ID,
    package: ID,
    signed_by: address,
    at: u64,
}

public struct UpgradeAuthorized has copy, drop {
    config: ID,
    /// The package version being upgraded.
    package: ID,
    policy: u8,
    digest: vector<u8>,
    signed_by: address,
    at: u64,
}

public struct UpgradeCommitted has copy, drop {
    config: ID,
    /// The new package version.
    package: ID,
    /// The cap's version number after the upgrade (1 = original publish).
    package_version_number: u64,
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
    transfer::share_object(new_config(option::none(), ctx));
}

fun new_config(upgrade_cap: Option<UpgradeCap>, ctx: &mut TxContext): Config {
    Config {
        id: object::new(ctx),
        version: VERSION,
        admin: ctx.sender(),
        pending_admin: option::none(),
        certification_fee: INITIAL_FEE_MIST,
        permit_fee: INITIAL_FEE_MIST,
        upgrade_cap,
    }
}

/// The admin deposits the `UpgradeCap` that publishing returned, once. It
/// must be this package's cap, not yet used for an upgrade (its package is
/// then still the original address). Run it in the transaction right after
/// the publish: nothing else in the registry works before it.
public fun deposit_upgrade_cap(config: &mut Config, upgrade_cap: UpgradeCap, ctx: &TxContext) {
    assert_admin(config, ctx);
    assert!(config.upgrade_cap.is_none(), EUpgradeCapAlreadyDeposited);
    assert!(upgrade_cap.upgrade_package().to_address() == this_package_address(), ENotThisPackage);
    let upgrade_cap_id = object::id(&upgrade_cap);
    let package_id = upgrade_cap.upgrade_package();
    config.upgrade_cap.fill(upgrade_cap);
    event::emit(UpgradeCapDeposited {
        config: object::id(config),
        upgrade_cap: upgrade_cap_id,
        package: package_id,
        signed_by: ctx.sender(),
        at: now(),
    });
}

/// The address this package was first published at (the type-tag anchor).
fun this_package_address(): address {
    address::from_ascii_bytes(type_name::with_original_ids<Config>().address_string().as_bytes())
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

// ───────────────────────── upgrades ─────────────────────────
//
// A custom upgrade policy in the sense of the Sui documentation: the only
// way to an `UpgradeTicket` for this package is through the admin. These two
// functions deliberately skip the version guard, so that the admin can
// always upgrade through any published version, even if a later version had
// a bug that made its own functions unusable.

/// The admin authorizes an upgrade. The ticket goes to the `Upgrade`
/// command of the same transaction, whose receipt goes to `commit_upgrade`.
public fun authorize_upgrade(config: &mut Config, policy: u8, digest: vector<u8>, ctx: &TxContext): UpgradeTicket {
    assert_admin(config, ctx);
    assert!(config.upgrade_cap.is_some(), EUpgradeCapNotDeposited);
    let ticket = config.upgrade_cap.borrow_mut().authorize_upgrade(policy, digest);
    event::emit(UpgradeAuthorized {
        config: object::id(config),
        package: ticket.ticket_package(),
        policy,
        digest: *ticket.ticket_digest(),
        signed_by: ctx.sender(),
        at: now(),
    });
    ticket
}

/// Completes the upgrade that `authorize_upgrade` started.
public fun commit_upgrade(config: &mut Config, receipt: UpgradeReceipt, ctx: &TxContext) {
    assert_admin(config, ctx);
    assert!(config.upgrade_cap.is_some(), EUpgradeCapNotDeposited);
    let upgrade_cap = config.upgrade_cap.borrow_mut();
    upgrade_cap.commit_upgrade(receipt);
    let package_id = upgrade_cap.upgrade_package();
    let package_version_number = upgrade_cap.version();
    event::emit(UpgradeCommitted {
        config: object::id(config),
        package: package_id,
        package_version_number,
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

public fun is_upgrade_cap_deposited(config: &Config): bool { config.upgrade_cap.is_some() }

public fun upgrade_cap_id(config: &Config): ID { object::id(config.upgrade_cap.borrow()) }

/// The latest package version (0x0 only in the middle of an upgrade).
public fun latest_package(config: &Config): ID { config.upgrade_cap.borrow().upgrade_package() }

/// 1 for the original publish, raised by each upgrade.
public fun package_version_number(config: &Config): u64 { config.upgrade_cap.borrow().version() }

public fun upgrade_policy(config: &Config): u8 { config.upgrade_cap.borrow().upgrade_policy() }

// ───────────────────────── package helpers ─────────────────────────

/// The network time, in milliseconds. Read through `clock::borrow`, which
/// the Sui framework recommends over taking a `&Clock` argument.
public(package) fun now(): u64 {
    clock::borrow().timestamp_ms()
}

/// Every function that writes calls this first. It also keeps the registry
/// closed until the admin has deposited the upgrade cap.
public(package) fun assert_current_version(config: &Config) {
    assert!(config.version == VERSION, EWrongVersion);
    assert!(config.upgrade_cap.is_some(), EUpgradeCapNotDeposited);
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
/// The address the tests pretend the package was published at. Unit tests
/// compile the package at 0x0, which the framework reads as "an upgrade is
/// in progress", so a cap for 0x0 could never authorize an upgrade.
const TEST_PACKAGE_ADDRESS: address = @0x5EE1;

#[test_only]
/// Stands in for publish + deposit, with a cap for `TEST_PACKAGE_ADDRESS`.
/// The deposit's own checks have their own tests.
public fun init_for_testing(ctx: &mut TxContext) {
    let upgrade_cap = sui::package::test_publish(object::id_from_address(TEST_PACKAGE_ADDRESS), ctx);
    transfer::share_object(new_config(option::some(upgrade_cap), ctx));
}

#[test_only]
/// The state right after publishing: no cap deposited yet.
public fun init_without_upgrade_cap_for_testing(ctx: &mut TxContext) {
    init(ctx);
}

#[test_only]
public fun test_package_address(): address { TEST_PACKAGE_ADDRESS }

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

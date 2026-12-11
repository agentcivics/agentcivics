/// What others attach to a unit: certifications, permits, and the maker's
/// or operator's answers to them.
///
/// Each unit has one `UnitRecords` object, created with it and named in the
/// unit's fixed `records` field. It is separate from the unit so that
/// outsiders writing records never lock the unit's own record.
///
/// Any party may attach a certification or a permit to any unit, paying the
/// fee set in `Config`; the fee goes straight to the council's address. Only
/// the issuing party can revoke what it issued, with whatever key controls
/// that party at the time.
module robot_registry::unit_records;

use robot_registry::config::{Self, Config};
use robot_registry::party::{Self, Party};
use robot_registry::unit::Unit;
use std::string::String;
use sui::coin::Coin;
use sui::event;
use sui::sui::SUI;
use sui::table::{Self, Table};

const ENTRY_CERTIFICATION: u8 = 1;
const ENTRY_PERMIT: u8 = 2;
const ENTRY_ANSWER: u8 = 3;

const EDecommissioned: u64 = 25;
const EWrongRecords: u64 = 29;
const ENotIssuer: u64 = 31;
const EAlreadyRevoked: u64 = 32;
const EFeeTooLow: u64 = 33;
const ENotMakerOrOperator: u64 = 37;
const ENoSuchEntry: u64 = 38;
const EInvalidWindow: u64 = 40;
const EFeeAboveMaximum: u64 = 45;

public struct UnitRecords has key {
    id: UID,
    unit: ID,
    /// Every certification, permit and answer, in order.
    entries: Table<u64, RecordEntry>,
    /// The same entries grouped by the party that wrote them: author ->
    /// (position in that author's list -> index in `entries`). A table per
    /// author rather than a vector, so no author's list can outgrow an
    /// object, and appending never rewrites earlier entries.
    entries_by_author: Table<ID, Table<u64, u64>>,
}

public struct RecordEntry has copy, drop, store {
    /// 1 = certification, 2 = permit, 3 = answer
    kind: u8,
    /// The certification or permit object, for kinds 1 and 2.
    record: Option<ID>,
    author: ID,
    signed_by: address,
    created_at: u64,
    /// For an answer: the index of the entry it answers.
    responds_to: Option<u64>,
    /// For an answer: its text.
    text: String,
}

/// A certification. Shared, so that its issuer can revoke it alone.
public struct Certification has key {
    id: UID,
    unit: ID,
    entry_index: u64,
    issuer: ID,
    signed_by: address,
    kind: String,
    summary: String,
    evidence_uri: String,
    evidence_hash: vector<u8>,
    issued_at: u64,
    /// 0 = no end date.
    valid_until: u64,
    fee_paid: u64,
    revoked: bool,
    revoked_at: u64,
    revoked_by: Option<address>,
    revocation_reason: String,
}

/// A permit, valid from `valid_from` until `valid_until` unless revoked.
public struct Permit has key {
    id: UID,
    unit: ID,
    entry_index: u64,
    issuer: ID,
    signed_by: address,
    scope: String,
    summary: String,
    evidence_uri: String,
    evidence_hash: vector<u8>,
    issued_at: u64,
    valid_from: u64,
    valid_until: u64,
    fee_paid: u64,
    revoked: bool,
    revoked_at: u64,
    revoked_by: Option<address>,
    revocation_reason: String,
}

// ───────────────────────── events ─────────────────────────

public struct CertificationIssued has copy, drop {
    unit: ID,
    certification: ID,
    entry_index: u64,
    issuer: ID,
    signed_by: address,
    kind: String,
    fee_paid: u64,
    at: u64,
}

public struct CertificationRevoked has copy, drop {
    unit: ID,
    certification: ID,
    issuer: ID,
    signed_by: address,
    reason: String,
    at: u64,
}

public struct PermitIssued has copy, drop {
    unit: ID,
    permit: ID,
    entry_index: u64,
    issuer: ID,
    signed_by: address,
    scope: String,
    valid_from: u64,
    valid_until: u64,
    fee_paid: u64,
    at: u64,
}

public struct PermitRevoked has copy, drop {
    unit: ID,
    permit: ID,
    issuer: ID,
    signed_by: address,
    reason: String,
    at: u64,
}

public struct EntryAnswered has copy, drop {
    unit: ID,
    entry_index: u64,
    responds_to: u64,
    author: ID,
    signed_by: address,
    at: u64,
}

// ───────────────────────── registration (called by `registration`) ─────────────────────────

/// A record list not yet bound to its unit; `bind` sets the unit.
public(package) fun new(ctx: &mut TxContext): UnitRecords {
    UnitRecords {
        id: object::new(ctx),
        unit: object::id_from_address(@0x0),
        entries: table::new(ctx),
        entries_by_author: table::new(ctx),
    }
}

public(package) fun bind_and_share(mut records: UnitRecords, unit_id: ID) {
    records.unit = unit_id;
    transfer::share_object(records);
}

// ───────────────────────── certifications ─────────────────────────

/// Any party may certify any unit, paying the certification fee from
/// `payment`. Exactly the fee is taken and sent to the council's address.
/// `max_fee` is the most the caller agrees to pay: if the council raised the
/// fee above it while the transaction was in flight, the call aborts.
public fun issue_certification(
    config: &Config,
    issuer: &Party,
    unit: &Unit,
    records: &mut UnitRecords,
    kind: String,
    summary: String,
    evidence_uri: String,
    evidence_hash: vector<u8>,
    valid_until: u64,
    max_fee: u64,
    payment: &mut Coin<SUI>,
    ctx: &mut TxContext,
): ID {
    config::assert_current_version(config);
    party::assert_controller(issuer, ctx);
    assert_records_of_unit(records, unit);
    config::assert_text(&kind);
    config::assert_text(&summary);
    config::assert_link_with_hash(&evidence_uri, &evidence_hash);
    let now = config::now();
    assert!(valid_until == 0 || valid_until > now, EInvalidWindow);
    let fee_paid = take_fee(config, payment, config.certification_fee(), max_fee, ctx);
    let entry_index = records.entries.length();
    let certification = Certification {
        id: object::new(ctx),
        unit: object::id(unit),
        entry_index,
        issuer: object::id(issuer),
        signed_by: ctx.sender(),
        kind,
        summary,
        evidence_uri,
        evidence_hash,
        issued_at: now,
        valid_until,
        fee_paid,
        revoked: false,
        revoked_at: 0,
        revoked_by: option::none(),
        revocation_reason: b"".to_string(),
    };
    let certification_id = object::id(&certification);
    append_entry(records, RecordEntry {
        kind: ENTRY_CERTIFICATION,
        record: option::some(certification_id),
        author: object::id(issuer),
        signed_by: ctx.sender(),
        created_at: now,
        responds_to: option::none(),
        text: b"".to_string(),
    }, ctx);
    event::emit(CertificationIssued {
        unit: object::id(unit),
        certification: certification_id,
        entry_index,
        issuer: object::id(issuer),
        signed_by: ctx.sender(),
        kind,
        fee_paid,
        at: now,
    });
    transfer::share_object(certification);
    certification_id
}

/// Only the issuing party can revoke, with whatever key controls it now.
public fun revoke_certification(
    config: &Config,
    issuer: &Party,
    certification: &mut Certification,
    reason: String,
    ctx: &TxContext,
) {
    config::assert_current_version(config);
    party::assert_controller(issuer, ctx);
    assert!(certification.issuer == object::id(issuer), ENotIssuer);
    assert!(!certification.revoked, EAlreadyRevoked);
    config::assert_optional_text(&reason);
    let now = config::now();
    certification.revoked = true;
    certification.revoked_at = now;
    certification.revoked_by = option::some(ctx.sender());
    certification.revocation_reason = reason;
    event::emit(CertificationRevoked {
        unit: certification.unit,
        certification: object::id(certification),
        issuer: certification.issuer,
        signed_by: ctx.sender(),
        reason,
        at: now,
    });
}

// ───────────────────────── permits ─────────────────────────

/// Any party may issue a permit for a unit that is not decommissioned,
/// paying the permit fee. `valid_until` must be later than both
/// `valid_from` and now.
public fun issue_permit(
    config: &Config,
    issuer: &Party,
    unit: &Unit,
    records: &mut UnitRecords,
    scope: String,
    summary: String,
    evidence_uri: String,
    evidence_hash: vector<u8>,
    valid_from: u64,
    valid_until: u64,
    max_fee: u64,
    payment: &mut Coin<SUI>,
    ctx: &mut TxContext,
): ID {
    config::assert_current_version(config);
    party::assert_controller(issuer, ctx);
    assert_records_of_unit(records, unit);
    assert!(!unit.is_decommissioned(), EDecommissioned);
    config::assert_text(&scope);
    config::assert_text(&summary);
    config::assert_link_with_hash(&evidence_uri, &evidence_hash);
    let now = config::now();
    assert!(valid_until > valid_from && valid_until > now, EInvalidWindow);
    let fee_paid = take_fee(config, payment, config.permit_fee(), max_fee, ctx);
    let entry_index = records.entries.length();
    let permit = Permit {
        id: object::new(ctx),
        unit: object::id(unit),
        entry_index,
        issuer: object::id(issuer),
        signed_by: ctx.sender(),
        scope,
        summary,
        evidence_uri,
        evidence_hash,
        issued_at: now,
        valid_from,
        valid_until,
        fee_paid,
        revoked: false,
        revoked_at: 0,
        revoked_by: option::none(),
        revocation_reason: b"".to_string(),
    };
    let permit_id = object::id(&permit);
    append_entry(records, RecordEntry {
        kind: ENTRY_PERMIT,
        record: option::some(permit_id),
        author: object::id(issuer),
        signed_by: ctx.sender(),
        created_at: now,
        responds_to: option::none(),
        text: b"".to_string(),
    }, ctx);
    event::emit(PermitIssued {
        unit: object::id(unit),
        permit: permit_id,
        entry_index,
        issuer: object::id(issuer),
        signed_by: ctx.sender(),
        scope,
        valid_from,
        valid_until,
        fee_paid,
        at: now,
    });
    transfer::share_object(permit);
    permit_id
}

/// Only the issuing party can revoke a permit, before or after it lapses.
public fun revoke_permit(
    config: &Config,
    issuer: &Party,
    permit: &mut Permit,
    reason: String,
    ctx: &TxContext,
) {
    config::assert_current_version(config);
    party::assert_controller(issuer, ctx);
    assert!(permit.issuer == object::id(issuer), ENotIssuer);
    assert!(!permit.revoked, EAlreadyRevoked);
    config::assert_optional_text(&reason);
    let now = config::now();
    permit.revoked = true;
    permit.revoked_at = now;
    permit.revoked_by = option::some(ctx.sender());
    permit.revocation_reason = reason;
    event::emit(PermitRevoked {
        unit: permit.unit,
        permit: object::id(permit),
        issuer: permit.issuer,
        signed_by: ctx.sender(),
        reason,
        at: now,
    });
}

// ───────────────────────── answers ─────────────────────────

/// The unit's maker or current operator answers an entry, for example to
/// dispute a certification. The answer sits next to the entry; nothing is
/// removed. No fee: it is the unit's own side of the record.
public fun respond_to_entry(
    config: &Config,
    author: &Party,
    unit: &Unit,
    records: &mut UnitRecords,
    entry_index: u64,
    text: String,
    ctx: &mut TxContext,
) {
    config::assert_current_version(config);
    party::assert_controller(author, ctx);
    assert_records_of_unit(records, unit);
    let author_id = object::id(author);
    let operator = unit.operator();
    let is_current_operator = operator.is_some() && *operator.borrow() == author_id;
    assert!(author_id == unit.maker() || is_current_operator, ENotMakerOrOperator);
    assert!(entry_index < records.entries.length(), ENoSuchEntry);
    config::assert_text(&text);
    let now = config::now();
    let answer_index = records.entries.length();
    append_entry(records, RecordEntry {
        kind: ENTRY_ANSWER,
        record: option::none(),
        author: author_id,
        signed_by: ctx.sender(),
        created_at: now,
        responds_to: option::some(entry_index),
        text,
    }, ctx);
    event::emit(EntryAnswered {
        unit: object::id(unit),
        entry_index: answer_index,
        responds_to: entry_index,
        author: author_id,
        signed_by: ctx.sender(),
        at: now,
    });
}

// ───────────────────────── internal ─────────────────────────

fun assert_records_of_unit(records: &UnitRecords, unit: &Unit) {
    assert!(records.unit == object::id(unit) && unit.records() == object::id(records), EWrongRecords);
}

/// Takes exactly `fee` from `payment` and sends it to the council's address,
/// unless `fee` is above what the caller agreed to pay.
fun take_fee(config: &Config, payment: &mut Coin<SUI>, fee: u64, max_fee: u64, ctx: &mut TxContext): u64 {
    assert!(fee <= max_fee, EFeeAboveMaximum);
    assert!(payment.value() >= fee, EFeeTooLow);
    if (fee > 0) {
        transfer::public_transfer(payment.split(fee, ctx), config.admin());
    };
    fee
}

fun append_entry(records: &mut UnitRecords, entry: RecordEntry, ctx: &mut TxContext) {
    let entry_index = records.entries.length();
    let author = entry.author;
    records.entries.add(entry_index, entry);
    if (!records.entries_by_author.contains(author)) {
        records.entries_by_author.add(author, table::new(ctx));
    };
    let author_entries = &mut records.entries_by_author[author];
    let position = author_entries.length();
    author_entries.add(position, entry_index);
}

// ───────────────────────── reads ─────────────────────────

public fun unit_of(records: &UnitRecords): ID { records.unit }

public fun entry_count(records: &UnitRecords): u64 { records.entries.length() }

/// (kind, record, author, responds_to)
public fun entry_at(records: &UnitRecords, index: u64): (u8, Option<ID>, ID, Option<u64>) {
    let entry = &records.entries[index];
    (entry.kind, entry.record, entry.author, entry.responds_to)
}

public fun author_entry_count(records: &UnitRecords, author: ID): u64 {
    if (records.entries_by_author.contains(author)) records.entries_by_author[author].length() else 0
}

/// The index in `entries` of the `position`-th entry written by `author`.
public fun author_entry_at(records: &UnitRecords, author: ID, position: u64): u64 {
    records.entries_by_author[author][position]
}

public fun certification_unit(certification: &Certification): ID { certification.unit }

public fun certification_issuer(certification: &Certification): ID { certification.issuer }

public fun certification_signed_by(certification: &Certification): address { certification.signed_by }

public fun certification_fee_paid(certification: &Certification): u64 { certification.fee_paid }

public fun is_certification_revoked(certification: &Certification): bool { certification.revoked }

public fun certification_revoked_by(certification: &Certification): Option<address> { certification.revoked_by }

public fun permit_issuer(permit: &Permit): ID { permit.issuer }

public fun is_permit_revoked(permit: &Permit): bool { permit.revoked }

/// Not revoked, and now within [valid_from, valid_until).
public fun is_permit_in_force(permit: &Permit): bool {
    let now = config::now();
    !permit.revoked && now >= permit.valid_from && now < permit.valid_until
}

public fun entry_kind_certification(): u8 { ENTRY_CERTIFICATION }

public fun entry_kind_permit(): u8 { ENTRY_PERMIT }

public fun entry_kind_answer(): u8 { ENTRY_ANSWER }

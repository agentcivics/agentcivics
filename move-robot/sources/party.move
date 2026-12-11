/// Parties: makers, operators and certifiers. A party is a shared record
/// controlled by one address, which may be a single key or a Sui multisig.
/// Control moves by a two-step hand-over that stays in the party's history.
module robot_registry::party;

use robot_registry::config::{Self, Config};
use std::string::String;
use sui::event;
use sui::table::{Self, Table};

const ENotController: u64 = 10;
const ENotPendingController: u64 = 11;
const ENoPendingHandover: u64 = 4;
const ESerialTaken: u64 = 26;

/// The list of every party, so a reader can enumerate them with a plain
/// node. Written only when a party is created.
public struct Directory has key {
    id: UID,
    parties: Table<u64, ID>,
}

public struct Party has key {
    id: UID,
    name: String,
    website: String,
    controller: address,
    pending_controller: Option<address>,
    created_at: u64,
    created_by: address,
    /// Every controller this party had, in order (index 0 is the creator).
    controller_history: Table<u64, ControllerTerm>,
    /// Every name and website this party had, in order (index 0 at creation).
    profile_history: Table<u64, ProfileEntry>,
    /// serial number -> unit, for units this party made. Serials are unique per maker.
    serials: Table<String, ID>,
    /// Units this party made, in registration order.
    units_made: Table<u64, ID>,
    /// Models this party registered, in order.
    models: Table<u64, ID>,
}

public struct ControllerTerm has copy, drop, store {
    controller: address,
    started_at: u64,
}

public struct ProfileEntry has copy, drop, store {
    name: String,
    website: String,
    signed_by: address,
    recorded_at: u64,
}

// ───────────────────────── events ─────────────────────────

public struct PartyCreated has copy, drop {
    party: ID,
    /// The creator, which becomes the controller.
    signed_by: address,
    name: String,
    website: String,
    at: u64,
}

public struct ControllerHandoverProposed has copy, drop {
    party: ID,
    signed_by: address,
    proposed_controller: address,
    at: u64,
}

public struct ControllerHandoverCancelled has copy, drop {
    party: ID,
    signed_by: address,
    cancelled_controller: address,
    at: u64,
}

public struct ControllerHandoverAccepted has copy, drop {
    party: ID,
    previous_controller: address,
    /// The new controller, which signed the acceptance.
    signed_by: address,
    at: u64,
}

public struct ProfileUpdated has copy, drop {
    party: ID,
    signed_by: address,
    name: String,
    website: String,
    at: u64,
}

// ───────────────────────── set-up ─────────────────────────

fun init(ctx: &mut TxContext) {
    transfer::share_object(Directory { id: object::new(ctx), parties: table::new(ctx) });
}

// ───────────────────────── functions ─────────────────────────

/// Anyone may create a party. The signer becomes its controller.
public fun create_party(
    config: &Config,
    directory: &mut Directory,
    name: String,
    website: String,
    ctx: &mut TxContext,
): ID {
    config::assert_current_version(config);
    config::assert_text(&name);
    config::assert_optional_text(&website);
    let now = config::now();
    let mut controller_history = table::new(ctx);
    controller_history.add(0, ControllerTerm { controller: ctx.sender(), started_at: now });
    let mut profile_history = table::new(ctx);
    profile_history.add(0, ProfileEntry { name, website, signed_by: ctx.sender(), recorded_at: now });
    let party = Party {
        id: object::new(ctx),
        name,
        website,
        controller: ctx.sender(),
        pending_controller: option::none(),
        created_at: now,
        created_by: ctx.sender(),
        controller_history,
        profile_history,
        serials: table::new(ctx),
        units_made: table::new(ctx),
        models: table::new(ctx),
    };
    let party_id = object::id(&party);
    let party_index = directory.parties.length();
    directory.parties.add(party_index, party_id);
    event::emit(PartyCreated { party: party_id, signed_by: ctx.sender(), name, website, at: now });
    transfer::share_object(party);
    party_id
}

/// First step of a controller hand-over. Replaces any earlier proposal.
public fun propose_controller(
    config: &Config,
    party: &mut Party,
    proposed_controller: address,
    ctx: &TxContext,
) {
    config::assert_current_version(config);
    assert_controller(party, ctx);
    party.pending_controller = option::some(proposed_controller);
    event::emit(ControllerHandoverProposed {
        party: object::id(party),
        signed_by: ctx.sender(),
        proposed_controller,
        at: config::now(),
    });
}

/// The controller withdraws a hand-over that was not accepted yet.
public fun cancel_controller_handover(config: &Config, party: &mut Party, ctx: &TxContext) {
    config::assert_current_version(config);
    assert_controller(party, ctx);
    assert!(party.pending_controller.is_some(), ENoPendingHandover);
    let cancelled_controller = party.pending_controller.extract();
    event::emit(ControllerHandoverCancelled {
        party: object::id(party),
        signed_by: ctx.sender(),
        cancelled_controller,
        at: config::now(),
    });
}

/// Second step: the proposed address accepts with its own signature. The
/// previous controller loses control in the same transaction.
public fun accept_controller(config: &Config, party: &mut Party, ctx: &TxContext) {
    config::assert_current_version(config);
    assert!(party.pending_controller.is_some(), ENoPendingHandover);
    assert!(*party.pending_controller.borrow() == ctx.sender(), ENotPendingController);
    let now = config::now();
    let previous_controller = party.controller;
    party.controller = ctx.sender();
    party.pending_controller = option::none();
    let term_index = party.controller_history.length();
    party.controller_history.add(term_index, ControllerTerm { controller: ctx.sender(), started_at: now });
    event::emit(ControllerHandoverAccepted {
        party: object::id(party),
        previous_controller,
        signed_by: ctx.sender(),
        at: now,
    });
}

/// The controller changes the party's name or website. Every version stays
/// in the profile history.
public fun update_profile(
    config: &Config,
    party: &mut Party,
    name: String,
    website: String,
    ctx: &TxContext,
) {
    config::assert_current_version(config);
    assert_controller(party, ctx);
    config::assert_text(&name);
    config::assert_optional_text(&website);
    let now = config::now();
    party.name = name;
    party.website = website;
    let entry_index = party.profile_history.length();
    party.profile_history.add(entry_index, ProfileEntry { name, website, signed_by: ctx.sender(), recorded_at: now });
    event::emit(ProfileUpdated { party: object::id(party), signed_by: ctx.sender(), name, website, at: now });
}

// ───────────────────────── reads ─────────────────────────

public fun name(party: &Party): String { party.name }

public fun website(party: &Party): String { party.website }

public fun controller(party: &Party): address { party.controller }

public fun pending_controller(party: &Party): Option<address> { party.pending_controller }

public fun created_at(party: &Party): u64 { party.created_at }

public fun controller_count(party: &Party): u64 { party.controller_history.length() }

public fun controller_at(party: &Party, index: u64): address { party.controller_history[index].controller }

public fun profile_count(party: &Party): u64 { party.profile_history.length() }

public fun unit_count(party: &Party): u64 { party.units_made.length() }

public fun unit_at(party: &Party, index: u64): ID { party.units_made[index] }

public fun model_count(party: &Party): u64 { party.models.length() }

public fun model_at(party: &Party, index: u64): ID { party.models[index] }

public fun unit_by_serial(party: &Party, serial_number: String): Option<ID> {
    if (party.serials.contains(serial_number)) option::some(party.serials[serial_number])
    else option::none()
}

public fun party_count(directory: &Directory): u64 { directory.parties.length() }

public fun party_at(directory: &Directory, index: u64): ID { directory.parties[index] }

// ───────────────────────── package helpers ─────────────────────────

/// The signer is the party's current controller.
public(package) fun assert_controller(party: &Party, ctx: &TxContext) {
    assert!(ctx.sender() == party.controller, ENotController);
}

/// Records a new unit under its maker. Aborts if the serial is taken.
public(package) fun add_unit(party: &mut Party, serial_number: String, unit_id: ID) {
    assert!(!party.serials.contains(serial_number), ESerialTaken);
    party.serials.add(serial_number, unit_id);
    let unit_index = party.units_made.length();
    party.units_made.add(unit_index, unit_id);
}

public(package) fun assert_serial_free(party: &Party, serial_number: &String) {
    assert!(!party.serials.contains(*serial_number), ESerialTaken);
}

public(package) fun add_model(party: &mut Party, model_id: ID) {
    let model_index = party.models.length();
    party.models.add(model_index, model_id);
}

// ───────────────────────── tests only ─────────────────────────

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) {
    init(ctx);
}

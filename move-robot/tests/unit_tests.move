#[test_only]
module robot_registry::unit_tests;

use robot_registry::config::{Self, Config};
use robot_registry::party::{Self, Party};
use robot_registry::registration;
use robot_registry::test_world::{
    Self as world,
    World,
    hash,
    text,
    long_text,
    maker_key,
    operator_a_key,
    operator_b_key,
    outsider_key,
    robot_key
};
use robot_registry::unit::{Self, Unit, Model};
use std::string::String;
use std::unit_test::assert_eq;
use sui::test_scenario::{Self as ts, Scenario};

// ───────────────────────── small helpers ─────────────────────────

fun with_unit(scenario: &mut Scenario, sender: address, world: &World): (Config, Unit) {
    scenario.next_tx(sender);
    (scenario.take_shared<Config>(), scenario.take_shared_by_id<Unit>(world.unit()))
}

fun party_of(scenario: &Scenario, party_id: ID): Party {
    scenario.take_shared_by_id<Party>(party_id)
}

fun give_back(config: Config, unit_object: Unit) {
    ts::return_shared(config);
    ts::return_shared(unit_object);
}

fun read_unit(scenario: &mut Scenario, world: &World): Unit {
    scenario.next_tx(maker_key());
    scenario.take_shared_by_id<Unit>(world.unit())
}

fun set_status_as(scenario: &mut Scenario, sender: address, custodian: ID, world: &World, status: u8) {
    let (config, mut unit_object) = with_unit(scenario, sender, world);
    let custodian_party = party_of(scenario, custodian);
    unit::set_status(&config, &custodian_party, &mut unit_object, status, scenario.ctx());
    ts::return_shared(custodian_party);
    give_back(config, unit_object);
}

fun record_firmware_of_model_as(
    scenario: &mut Scenario,
    sender: address,
    custodian: ID,
    world: &World,
    firmware_hash: vector<u8>,
) {
    let (config, mut unit_object) = with_unit(scenario, sender, world);
    let custodian_party = party_of(scenario, custodian);
    let model_object = scenario.take_shared_by_id<Model>(world.model());
    unit::record_firmware_of_model(
        &config,
        &custodian_party,
        &mut unit_object,
        &model_object,
        firmware_hash,
        text(b"1.1.0"),
        scenario.ctx(),
    );
    ts::return_shared(custodian_party);
    ts::return_shared(model_object);
    give_back(config, unit_object);
}

fun report_firmware_of_model_as(scenario: &mut Scenario, sender: address, world: &World, firmware_hash: vector<u8>) {
    let (config, mut unit_object) = with_unit(scenario, sender, world);
    let model_object = scenario.take_shared_by_id<Model>(world.model());
    unit::report_firmware_of_model(&config, &mut unit_object, &model_object, firmware_hash, text(b"1.2.0"), scenario.ctx());
    ts::return_shared(model_object);
    give_back(config, unit_object);
}

fun decline_as(scenario: &mut Scenario, sender: address, world: &World, action: String, context_hash: vector<u8>) {
    let (config, mut unit_object) = with_unit(scenario, sender, world);
    unit::record_declined_action(&config, &mut unit_object, action, text(b"No-fly zone active"), context_hash, scenario.ctx());
    give_back(config, unit_object);
}

fun cancel_nomination_as(scenario: &mut Scenario, sender: address, custodian: ID, world: &World) {
    let (config, mut unit_object) = with_unit(scenario, sender, world);
    let custodian_party = party_of(scenario, custodian);
    unit::cancel_nomination(&config, &custodian_party, &mut unit_object, scenario.ctx());
    ts::return_shared(custodian_party);
    give_back(config, unit_object);
}

fun release_as(scenario: &mut Scenario, sender: address, operator: ID, world: &World) {
    let (config, mut unit_object) = with_unit(scenario, sender, world);
    let operator_party = party_of(scenario, operator);
    unit::release_operator(&config, &operator_party, &mut unit_object, scenario.ctx());
    ts::return_shared(operator_party);
    give_back(config, unit_object);
}

fun revoke_key_as(scenario: &mut Scenario, sender: address, custodian: ID, world: &World) {
    let (config, mut unit_object) = with_unit(scenario, sender, world);
    let custodian_party = party_of(scenario, custodian);
    unit::revoke_robot_key(&config, &custodian_party, &mut unit_object, scenario.ctx());
    ts::return_shared(custodian_party);
    give_back(config, unit_object);
}

fun decommission_with_reason(scenario: &mut Scenario, sender: address, custodian: ID, world: &World, reason: String) {
    let (config, mut unit_object) = with_unit(scenario, sender, world);
    let custodian_party = party_of(scenario, custodian);
    unit::decommission(&config, &custodian_party, &mut unit_object, reason, scenario.ctx());
    ts::return_shared(custodian_party);
    give_back(config, unit_object);
}

// ───────────────────────── models ─────────────────────────

#[test]
fun maker_registers_a_model_listed_on_its_party() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    scenario.next_tx(maker_key());
    let model_object = scenario.take_shared_by_id<Model>(world.model());
    assert_eq!(model_object.model_maker(), world.maker());
    assert_eq!(model_object.model_name(), text(b"Courier X1"));
    assert_eq!(model_object.model_code(), text(b"CX1"));
    assert_eq!(model_object.model_unit_count(), 1);
    assert_eq!(model_object.model_unit_at(0), world.unit());
    assert_eq!(model_object.model_release_count(), 1);
    assert!(model_object.model_has_release(hash(1)));
    let maker_party = party_of(&scenario, world.maker());
    assert_eq!(maker_party.model_count(), 1);
    assert_eq!(maker_party.model_at(0), world.model());
    ts::return_shared(maker_party);
    ts::return_shared(model_object);
    scenario.end();
}

fun register_model_as(scenario: &mut Scenario, sender: address, maker: ID, model_code: String, details_uri: String, details_hash: vector<u8>) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let mut maker_party = party_of(scenario, maker);
    unit::register_model(&config, &mut maker_party, text(b"Model"), model_code, details_uri, details_hash, scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(maker_party);
}

#[test, expected_failure(abort_code = party::ENotController)]
fun outsider_cannot_register_a_model_for_the_maker() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    register_model_as(&mut scenario, outsider_key(), world.maker(), text(b"FAKE"), text(b""), vector[]);
    abort
}

#[test, expected_failure(abort_code = config::EEmptyText)]
fun model_code_is_required() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    register_model_as(&mut scenario, maker_key(), world.maker(), text(b""), text(b""), vector[]);
    abort
}

#[test, expected_failure(abort_code = config::EEvidenceIncomplete)]
fun model_datasheet_link_needs_its_hash() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    register_model_as(&mut scenario, maker_key(), world.maker(), text(b"CX2"), text(b"https://example.org"), vector[]);
    abort
}

#[test, expected_failure(abort_code = config::EBadHash)]
fun model_datasheet_hash_must_be_32_bytes() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    register_model_as(&mut scenario, maker_key(), world.maker(), text(b"CX2"), text(b"https://example.org"), vector[1, 2, 3]);
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun register_model_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::lock_out_this_version(&mut scenario);
    register_model_as(&mut scenario, maker_key(), world.maker(), text(b"CX2"), text(b""), vector[]);
    abort
}

// ── firmware releases ──

#[test]
fun maker_publishes_firmware_releases() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::publish_release(&mut scenario, maker_key(), world.maker(), world.model(), hash(2));
    scenario.next_tx(maker_key());
    let model_object = scenario.take_shared_by_id<Model>(world.model());
    assert_eq!(model_object.model_release_count(), 2);
    assert!(model_object.model_has_release(hash(2)));
    assert!(!model_object.model_has_release(hash(3)));
    ts::return_shared(model_object);
    scenario.end();
}

#[test, expected_failure(abort_code = unit::EReleaseExists)]
fun a_release_hash_is_published_once() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::publish_release(&mut scenario, maker_key(), world.maker(), world.model(), hash(1));
    abort
}

#[test, expected_failure(abort_code = party::ENotController)]
fun outsider_cannot_publish_a_release_with_the_makers_party() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::publish_release(&mut scenario, outsider_key(), world.maker(), world.model(), hash(2));
    abort
}

#[test, expected_failure(abort_code = unit::ENotMakerOfModel)]
fun another_party_cannot_publish_a_release_for_the_model() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::publish_release(&mut scenario, outsider_key(), world.outsider(), world.model(), hash(2));
    abort
}

#[test, expected_failure(abort_code = config::EBadHash)]
fun release_hash_must_be_32_bytes() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::publish_release(&mut scenario, maker_key(), world.maker(), world.model(), vector[1]);
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun publish_release_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::lock_out_this_version(&mut scenario);
    world::publish_release(&mut scenario, maker_key(), world.maker(), world.model(), hash(2));
    abort
}

// ───────────────────────── registration ─────────────────────────

#[test]
fun registered_unit_holds_its_fixed_fields() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let unit_object = read_unit(&mut scenario, &world);
    assert_eq!(unit_object.maker(), world.maker());
    assert_eq!(unit_object.registered_by(), maker_key());
    assert_eq!(unit_object.model(), option::some(world.model()));
    assert_eq!(unit_object.serial_number(), text(b"SN-0001"));
    assert_eq!(unit_object.shipped_firmware_hash(), hash(1));
    assert_eq!(unit_object.shipped_firmware_version(), text(b"1.0.0"));
    assert_eq!(unit_object.records(), world.records());
    assert_eq!(unit_object.status(), unit::status_active());
    assert!(unit_object.operator().is_none());
    assert_eq!(unit_object.custodian(), world.maker());
    assert!(unit_object.robot_key().is_none());
    assert_eq!(unit_object.current_firmware_hash(), hash(1));
    assert!(!unit_object.is_decommissioned());
    assert_eq!(unit_object.firmware_entry_count(), 1);
    let (firmware_hash, signed_by, by_robot, matches_release) = unit_object.firmware_entry_at(0);
    assert_eq!(firmware_hash, hash(1));
    assert_eq!(signed_by, maker_key());
    assert!(!by_robot);
    assert!(matches_release);
    let maker_party = party_of(&scenario, world.maker());
    assert_eq!(maker_party.unit_count(), 1);
    assert_eq!(maker_party.unit_at(0), world.unit());
    assert_eq!(maker_party.unit_by_serial(text(b"SN-0001")), option::some(world.unit()));
    assert!(maker_party.unit_by_serial(text(b"SN-9999")).is_none());
    ts::return_shared(maker_party);
    ts::return_shared(unit_object);
    scenario.end();
}

#[test]
fun unit_shipped_with_unreleased_firmware_says_so() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    scenario.next_tx(maker_key());
    let config = scenario.take_shared<Config>();
    let mut maker_party = party_of(&scenario, world.maker());
    let mut model_object = scenario.take_shared_by_id<Model>(world.model());
    let unit_id = registration::register_unit_of_model(
        &config,
        &mut maker_party,
        &mut model_object,
        text(b"SN-0002"),
        hash(7),
        text(b"0.9-beta"),
        text(b"https://example.org/sn2"),
        hash(8),
        scenario.ctx(),
    );
    ts::return_shared(config);
    ts::return_shared(maker_party);
    ts::return_shared(model_object);
    scenario.next_tx(maker_key());
    let unit_object = scenario.take_shared_by_id<Unit>(unit_id);
    let (_, _, _, matches_release) = unit_object.firmware_entry_at(0);
    assert!(!matches_release);
    ts::return_shared(unit_object);
    scenario.end();
}

#[test]
fun maker_registers_a_unit_without_a_model() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let (unit_id, records_id) = world::register_plain_unit(&mut scenario, maker_key(), world.maker(), b"SN-PLAIN");
    scenario.next_tx(maker_key());
    let unit_object = scenario.take_shared_by_id<Unit>(unit_id);
    assert!(unit_object.model().is_none());
    assert_eq!(unit_object.records(), records_id);
    let (_, _, _, matches_release) = unit_object.firmware_entry_at(0);
    assert!(!matches_release);
    ts::return_shared(unit_object);
    scenario.end();
}

#[test, expected_failure(abort_code = party::ESerialTaken)]
fun serial_numbers_are_unique_per_maker() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::register_plain_unit(&mut scenario, maker_key(), world.maker(), b"SN-0001");
    abort
}

#[test]
fun two_makers_may_use_the_same_serial() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::register_plain_unit(&mut scenario, outsider_key(), world.outsider(), b"SN-0001");
    scenario.end();
}

#[test, expected_failure(abort_code = party::ENotController)]
fun outsider_cannot_register_a_unit_with_the_makers_party() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::register_plain_unit(&mut scenario, outsider_key(), world.maker(), b"FAKE-1");
    abort
}

#[test, expected_failure(abort_code = unit::ENotMakerOfModel)]
fun outsider_cannot_register_a_unit_under_the_makers_model() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::register_unit_of_model(&mut scenario, outsider_key(), world.outsider(), world.model(), b"FAKE-2");
    abort
}

#[test, expected_failure(abort_code = party::ENotController)]
fun outsider_cannot_register_under_the_model_with_the_makers_party() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::register_unit_of_model(&mut scenario, outsider_key(), world.maker(), world.model(), b"FAKE-3");
    abort
}

fun register_plain_unit_with(scenario: &mut Scenario, world: &World, serial_number: String, shipped_hash: vector<u8>, version: String) {
    scenario.next_tx(maker_key());
    let config = scenario.take_shared<Config>();
    let mut maker_party = party_of(scenario, world.maker());
    registration::register_unit(&config, &mut maker_party, serial_number, shipped_hash, version, text(b""), vector[], scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(maker_party);
}

#[test, expected_failure(abort_code = config::EBadHash)]
fun shipped_firmware_hash_must_be_32_bytes() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    register_plain_unit_with(&mut scenario, &world, text(b"SN-X"), vector[1, 2], text(b"1.0"));
    abort
}

#[test, expected_failure(abort_code = config::EEmptyText)]
fun serial_number_is_required() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    register_plain_unit_with(&mut scenario, &world, text(b""), hash(1), text(b"1.0"));
    abort
}

#[test, expected_failure(abort_code = config::ETextTooLong)]
fun serial_number_capped_at_280_bytes() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    register_plain_unit_with(&mut scenario, &world, long_text(281), hash(1), text(b"1.0"));
    abort
}

#[test, expected_failure(abort_code = config::EEmptyText)]
fun shipped_firmware_version_is_required() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    register_plain_unit_with(&mut scenario, &world, text(b"SN-X"), hash(1), text(b""));
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun register_unit_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::lock_out_this_version(&mut scenario);
    world::register_plain_unit(&mut scenario, maker_key(), world.maker(), b"SN-X");
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun register_unit_of_model_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::lock_out_this_version(&mut scenario);
    world::register_unit_of_model(&mut scenario, maker_key(), world.maker(), world.model(), b"SN-X");
    abort
}

// ───────────────────────── hand-over ─────────────────────────

#[test]
fun first_sale_then_resale_without_the_maker() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::nominate(&mut scenario, operator_a_key(), world.operator_a(), world.unit(), world.operator_b());
    world::accept(&mut scenario, operator_b_key(), world.operator_b(), world.unit());
    let unit_object = read_unit(&mut scenario, &world);
    assert_eq!(unit_object.operator(), option::some(world.operator_b()));
    assert_eq!(unit_object.custodian(), world.operator_b());
    assert!(unit_object.nominated_operator().is_none());
    assert_eq!(unit_object.operator_term_count(), 2);
    let (first_operator, first_named_by, first_started, first_ended) = unit_object.operator_term_at(0);
    assert_eq!(first_operator, world.operator_a());
    assert_eq!(first_named_by, world.maker());
    assert!(first_ended >= first_started && first_ended > 0);
    let (second_operator, second_named_by, _, second_ended) = unit_object.operator_term_at(1);
    assert_eq!(second_operator, world.operator_b());
    assert_eq!(second_named_by, world.operator_a());
    assert_eq!(second_ended, 0);
    ts::return_shared(unit_object);
    scenario.end();
}

#[test]
fun a_new_nomination_replaces_the_old_one() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::nominate(&mut scenario, maker_key(), world.maker(), world.unit(), world.operator_a());
    world::nominate(&mut scenario, maker_key(), world.maker(), world.unit(), world.operator_b());
    let unit_object = read_unit(&mut scenario, &world);
    assert_eq!(unit_object.nominated_operator(), option::some(world.operator_b()));
    ts::return_shared(unit_object);
    scenario.end();
}

#[test, expected_failure(abort_code = unit::ENotCustodian)]
fun outsider_cannot_nominate_itself() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    nominate_self(&mut scenario, outsider_key(), world.outsider(), &world);
    abort
}

/// The same party passed as custodian and as nominee.
fun nominate_self(scenario: &mut Scenario, sender: address, party_id: ID, world: &World) {
    let (config, mut unit_object) = with_unit(scenario, sender, world);
    let party_object = party_of(scenario, party_id);
    unit::nominate_operator(&config, &party_object, &mut unit_object, &party_object, scenario.ctx());
    ts::return_shared(party_object);
    give_back(config, unit_object);
}

#[test, expected_failure(abort_code = party::ENotController)]
fun outsider_cannot_nominate_with_the_makers_party() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::nominate(&mut scenario, outsider_key(), world.maker(), world.unit(), world.outsider());
    abort
}

#[test, expected_failure(abort_code = unit::ENotCustodian)]
fun maker_cannot_nominate_after_the_sale() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::nominate(&mut scenario, maker_key(), world.maker(), world.unit(), world.outsider());
    abort
}

#[test, expected_failure(abort_code = unit::ENotCustodian)]
fun former_operator_cannot_nominate() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::nominate(&mut scenario, operator_a_key(), world.operator_a(), world.unit(), world.operator_b());
    world::accept(&mut scenario, operator_b_key(), world.operator_b(), world.unit());
    world::nominate(&mut scenario, operator_a_key(), world.operator_a(), world.unit(), world.outsider());
    abort
}

#[test, expected_failure(abort_code = unit::ENominatingCustodian)]
fun custodian_cannot_nominate_itself() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    nominate_self(&mut scenario, maker_key(), world.maker(), &world);
    abort
}

#[test, expected_failure(abort_code = unit::EDecommissioned)]
fun nominate_refused_after_decommissioning() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    world::nominate(&mut scenario, maker_key(), world.maker(), world.unit(), world.operator_a());
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun nominate_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::lock_out_this_version(&mut scenario);
    world::nominate(&mut scenario, maker_key(), world.maker(), world.unit(), world.operator_a());
    abort
}

#[test, expected_failure(abort_code = unit::ENoNomination)]
fun cancelled_nomination_cannot_be_accepted() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::nominate(&mut scenario, maker_key(), world.maker(), world.unit(), world.operator_a());
    cancel_nomination_as(&mut scenario, maker_key(), world.maker(), &world);
    world::accept(&mut scenario, operator_a_key(), world.operator_a(), world.unit());
    abort
}

#[test, expected_failure(abort_code = unit::ENoNomination)]
fun cancel_without_a_nomination() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    cancel_nomination_as(&mut scenario, maker_key(), world.maker(), &world);
    abort
}

#[test, expected_failure(abort_code = unit::ENotCustodian)]
fun nominee_cannot_cancel_its_nomination() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::nominate(&mut scenario, maker_key(), world.maker(), world.unit(), world.operator_a());
    cancel_nomination_as(&mut scenario, operator_a_key(), world.operator_a(), &world);
    abort
}

#[test, expected_failure(abort_code = unit::EDecommissioned)]
fun cancel_nomination_refused_after_decommissioning() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    cancel_nomination_as(&mut scenario, maker_key(), world.maker(), &world);
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun cancel_nomination_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::nominate(&mut scenario, maker_key(), world.maker(), world.unit(), world.operator_a());
    world::lock_out_this_version(&mut scenario);
    cancel_nomination_as(&mut scenario, maker_key(), world.maker(), &world);
    abort
}

#[test, expected_failure(abort_code = unit::ENoNomination)]
fun accept_without_a_nomination() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::accept(&mut scenario, operator_a_key(), world.operator_a(), world.unit());
    abort
}

#[test, expected_failure(abort_code = unit::ENotNominatedOperator)]
fun another_operator_cannot_accept_a_nomination() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::nominate(&mut scenario, maker_key(), world.maker(), world.unit(), world.operator_a());
    world::accept(&mut scenario, operator_b_key(), world.operator_b(), world.unit());
    abort
}

#[test, expected_failure(abort_code = party::ENotController)]
fun outsider_cannot_accept_with_the_nominees_party() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::nominate(&mut scenario, maker_key(), world.maker(), world.unit(), world.operator_a());
    world::accept(&mut scenario, outsider_key(), world.operator_a(), world.unit());
    abort
}

#[test, expected_failure(abort_code = unit::EDecommissioned)]
fun accept_refused_after_decommissioning() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::nominate(&mut scenario, maker_key(), world.maker(), world.unit(), world.operator_a());
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    world::accept(&mut scenario, operator_a_key(), world.operator_a(), world.unit());
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun accept_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::nominate(&mut scenario, maker_key(), world.maker(), world.unit(), world.operator_a());
    world::lock_out_this_version(&mut scenario);
    world::accept(&mut scenario, operator_a_key(), world.operator_a(), world.unit());
    abort
}

#[test]
fun operator_steps_down_and_custody_returns_to_the_maker() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::nominate(&mut scenario, operator_a_key(), world.operator_a(), world.unit(), world.operator_b());
    release_as(&mut scenario, operator_a_key(), world.operator_a(), &world);
    let unit_object = read_unit(&mut scenario, &world);
    assert!(unit_object.operator().is_none());
    assert!(unit_object.nominated_operator().is_none());
    assert_eq!(unit_object.custodian(), world.maker());
    let (_, _, _, ended_at) = unit_object.operator_term_at(0);
    assert!(ended_at > 0);
    ts::return_shared(unit_object);
    // the maker holds the unit again and can act on it
    set_status_as(&mut scenario, maker_key(), world.maker(), &world, unit::status_paused());
    scenario.end();
}

#[test, expected_failure(abort_code = unit::ENotCurrentOperator)]
fun former_operator_cannot_step_down() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::nominate(&mut scenario, operator_a_key(), world.operator_a(), world.unit(), world.operator_b());
    world::accept(&mut scenario, operator_b_key(), world.operator_b(), world.unit());
    release_as(&mut scenario, operator_a_key(), world.operator_a(), &world);
    abort
}

#[test, expected_failure(abort_code = unit::ENotCurrentOperator)]
fun maker_cannot_take_a_sold_unit_back() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    release_as(&mut scenario, maker_key(), world.maker(), &world);
    abort
}

#[test, expected_failure(abort_code = party::ENotController)]
fun outsider_cannot_step_down_for_the_operator() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    release_as(&mut scenario, outsider_key(), world.operator_a(), &world);
    abort
}

#[test, expected_failure(abort_code = unit::EDecommissioned)]
fun step_down_refused_after_decommissioning() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::decommission(&mut scenario, operator_a_key(), world.operator_a(), world.unit());
    release_as(&mut scenario, operator_a_key(), world.operator_a(), &world);
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun step_down_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::lock_out_this_version(&mut scenario);
    release_as(&mut scenario, operator_a_key(), world.operator_a(), &world);
    abort
}

// ───────────────────────── status ─────────────────────────

#[test]
fun custodian_pauses_and_resumes() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    set_status_as(&mut scenario, maker_key(), world.maker(), &world, unit::status_paused());
    world::sell_to_operator_a(&mut scenario, &world);
    set_status_as(&mut scenario, operator_a_key(), world.operator_a(), &world, unit::status_active());
    let unit_object = read_unit(&mut scenario, &world);
    assert_eq!(unit_object.status(), unit::status_active());
    ts::return_shared(unit_object);
    scenario.end();
}

#[test, expected_failure(abort_code = unit::ENotCustodian)]
fun maker_cannot_change_status_after_the_sale() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    set_status_as(&mut scenario, maker_key(), world.maker(), &world, unit::status_paused());
    abort
}

#[test, expected_failure(abort_code = unit::EInvalidStatus)]
fun unknown_status_is_refused() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    set_status_as(&mut scenario, maker_key(), world.maker(), &world, 7);
    abort
}

#[test, expected_failure(abort_code = unit::EDecommissioned)]
fun status_frozen_after_decommissioning() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    set_status_as(&mut scenario, maker_key(), world.maker(), &world, unit::status_active());
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun set_status_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::lock_out_this_version(&mut scenario);
    set_status_as(&mut scenario, maker_key(), world.maker(), &world, unit::status_paused());
    abort
}

// ───────────────────────── robot key ─────────────────────────

#[test]
fun custodian_sets_rotates_and_revokes_the_robot_key_with_evidence() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let (config, mut unit_object) = with_unit(&mut scenario, maker_key(), &world);
    let maker_party = party_of(&scenario, world.maker());
    unit::set_robot_key(
        &config,
        &maker_party,
        &mut unit_object,
        robot_key(),
        text(b"https://vendor.example/attestation/abc"),
        hash(5),
        scenario.ctx(),
    );
    unit::set_robot_key(&config, &maker_party, &mut unit_object, @0x708, text(b""), vector[], scenario.ctx());
    assert_eq!(unit_object.robot_key(), option::some(@0x708));
    unit::revoke_robot_key(&config, &maker_party, &mut unit_object, scenario.ctx());
    assert!(unit_object.robot_key().is_none());
    assert_eq!(unit_object.robot_key_entry_count(), 3);
    ts::return_shared(maker_party);
    give_back(config, unit_object);
    scenario.end();
}

#[test, expected_failure(abort_code = config::EEvidenceIncomplete)]
fun key_evidence_needs_both_link_and_hash() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let (config, mut unit_object) = with_unit(&mut scenario, maker_key(), &world);
    let maker_party = party_of(&scenario, world.maker());
    unit::set_robot_key(&config, &maker_party, &mut unit_object, robot_key(), text(b""), hash(5), scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = unit::ENotCustodian)]
fun outsider_cannot_set_the_robot_key() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, outsider_key(), world.outsider(), world.unit(), outsider_key());
    abort
}

#[test, expected_failure(abort_code = unit::ENotCustodian)]
fun maker_cannot_set_the_robot_key_after_the_sale() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    abort
}

#[test, expected_failure(abort_code = unit::EDecommissioned)]
fun robot_key_frozen_after_decommissioning() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun set_robot_key_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::lock_out_this_version(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    abort
}

#[test, expected_failure(abort_code = unit::ENoRobotKey)]
fun revoke_without_a_robot_key() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    revoke_key_as(&mut scenario, maker_key(), world.maker(), &world);
    abort
}

#[test, expected_failure(abort_code = unit::ENotCustodian)]
fun maker_cannot_revoke_the_robot_key_after_the_sale() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    world::sell_to_operator_a(&mut scenario, &world);
    revoke_key_as(&mut scenario, maker_key(), world.maker(), &world);
    abort
}

#[test, expected_failure(abort_code = unit::EDecommissioned)]
fun revoke_robot_key_refused_after_decommissioning() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    revoke_key_as(&mut scenario, maker_key(), world.maker(), &world);
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun revoke_robot_key_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    world::lock_out_this_version(&mut scenario);
    revoke_key_as(&mut scenario, maker_key(), world.maker(), &world);
    abort
}

// ───────────────────────── firmware ─────────────────────────

#[test]
fun firmware_history_keeps_every_entry_and_the_shipped_hash() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::set_robot_key(&mut scenario, operator_a_key(), world.operator_a(), world.unit(), robot_key());
    world::publish_release(&mut scenario, maker_key(), world.maker(), world.model(), hash(2));
    record_firmware_of_model_as(&mut scenario, operator_a_key(), world.operator_a(), &world, hash(2));
    report_firmware_of_model_as(&mut scenario, robot_key(), &world, hash(3));
    let unit_object = read_unit(&mut scenario, &world);
    assert_eq!(unit_object.firmware_entry_count(), 3);
    assert_eq!(unit_object.shipped_firmware_hash(), hash(1));
    assert_eq!(unit_object.current_firmware_hash(), hash(3));
    let (operator_hash, operator_signer, operator_by_robot, operator_matches) = unit_object.firmware_entry_at(1);
    assert_eq!(operator_hash, hash(2));
    assert_eq!(operator_signer, operator_a_key());
    assert!(!operator_by_robot);
    assert!(operator_matches);
    let (robot_hash, robot_signer, robot_by_robot, robot_matches) = unit_object.firmware_entry_at(2);
    assert_eq!(robot_hash, hash(3));
    assert_eq!(robot_signer, robot_key());
    assert!(robot_by_robot);
    assert!(!robot_matches);
    ts::return_shared(unit_object);
    scenario.end();
}

#[test]
fun firmware_on_a_unit_without_a_model() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let (unit_id, _) = world::register_plain_unit(&mut scenario, maker_key(), world.maker(), b"SN-PLAIN");
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), unit_id, robot_key());
    scenario.next_tx(maker_key());
    let config = scenario.take_shared<Config>();
    let maker_party = party_of(&scenario, world.maker());
    let mut unit_object = scenario.take_shared_by_id<Unit>(unit_id);
    unit::record_firmware(&config, &maker_party, &mut unit_object, hash(2), text(b"1.1"), scenario.ctx());
    ts::return_shared(maker_party);
    give_back(config, unit_object);
    scenario.next_tx(robot_key());
    let config = scenario.take_shared<Config>();
    let mut unit_object = scenario.take_shared_by_id<Unit>(unit_id);
    unit::report_firmware(&config, &mut unit_object, hash(3), text(b"1.2"), scenario.ctx());
    assert_eq!(unit_object.firmware_entry_count(), 3);
    give_back(config, unit_object);
    scenario.end();
}

#[test, expected_failure(abort_code = unit::EModelRequired)]
fun record_firmware_without_the_model_is_refused_for_a_model_unit() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let (config, mut unit_object) = with_unit(&mut scenario, maker_key(), &world);
    let maker_party = party_of(&scenario, world.maker());
    unit::record_firmware(&config, &maker_party, &mut unit_object, hash(2), text(b"1.1"), scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = unit::EModelRequired)]
fun report_firmware_without_the_model_is_refused_for_a_model_unit() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    let (config, mut unit_object) = with_unit(&mut scenario, robot_key(), &world);
    unit::report_firmware(&config, &mut unit_object, hash(2), text(b"1.1"), scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = unit::EWrongModel)]
fun firmware_checked_against_another_model_is_refused() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let other_model = world::register_model(&mut scenario, maker_key(), world.maker());
    let (config, mut unit_object) = with_unit(&mut scenario, maker_key(), &world);
    let maker_party = party_of(&scenario, world.maker());
    let model_object = scenario.take_shared_by_id<Model>(other_model);
    unit::record_firmware_of_model(&config, &maker_party, &mut unit_object, &model_object, hash(2), text(b"1.1"), scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = unit::EWrongModel)]
fun robot_report_checked_against_another_model_is_refused() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let other_model = world::register_model(&mut scenario, maker_key(), world.maker());
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    let (config, mut unit_object) = with_unit(&mut scenario, robot_key(), &world);
    let model_object = scenario.take_shared_by_id<Model>(other_model);
    unit::report_firmware_of_model(&config, &mut unit_object, &model_object, hash(2), text(b"1.1"), scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = unit::EWrongModel)]
fun a_model_cannot_be_passed_for_a_unit_without_one() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let (unit_id, _) = world::register_plain_unit(&mut scenario, maker_key(), world.maker(), b"SN-PLAIN");
    scenario.next_tx(maker_key());
    let config = scenario.take_shared<Config>();
    let maker_party = party_of(&scenario, world.maker());
    let mut unit_object = scenario.take_shared_by_id<Unit>(unit_id);
    let model_object = scenario.take_shared_by_id<Model>(world.model());
    unit::record_firmware_of_model(&config, &maker_party, &mut unit_object, &model_object, hash(2), text(b"1.1"), scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = unit::ENotCustodian)]
fun maker_cannot_record_firmware_after_the_sale() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    record_firmware_of_model_as(&mut scenario, maker_key(), world.maker(), &world, hash(2));
    abort
}

#[test, expected_failure(abort_code = config::EBadHash)]
fun firmware_hash_must_be_32_bytes() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    record_firmware_of_model_as(&mut scenario, maker_key(), world.maker(), &world, vector[1]);
    abort
}

#[test, expected_failure(abort_code = unit::EDecommissioned)]
fun record_firmware_refused_after_decommissioning() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    record_firmware_of_model_as(&mut scenario, maker_key(), world.maker(), &world, hash(2));
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun record_firmware_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::lock_out_this_version(&mut scenario);
    record_firmware_of_model_as(&mut scenario, maker_key(), world.maker(), &world, hash(2));
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun record_plain_firmware_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let (unit_id, _) = world::register_plain_unit(&mut scenario, maker_key(), world.maker(), b"SN-PLAIN");
    world::lock_out_this_version(&mut scenario);
    scenario.next_tx(maker_key());
    let config = scenario.take_shared<Config>();
    let maker_party = party_of(&scenario, world.maker());
    let mut unit_object = scenario.take_shared_by_id<Unit>(unit_id);
    unit::record_firmware(&config, &maker_party, &mut unit_object, hash(2), text(b"1.1"), scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = unit::ENotRobotKey)]
fun operator_cannot_report_as_the_robot() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::set_robot_key(&mut scenario, operator_a_key(), world.operator_a(), world.unit(), robot_key());
    report_firmware_of_model_as(&mut scenario, operator_a_key(), &world, hash(2));
    abort
}

#[test, expected_failure(abort_code = unit::ENotRobotKey)]
fun report_without_any_robot_key() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    report_firmware_of_model_as(&mut scenario, robot_key(), &world, hash(2));
    abort
}

#[test, expected_failure(abort_code = unit::ENotRobotKey)]
fun plain_report_by_a_stranger_is_refused() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let (unit_id, _) = world::register_plain_unit(&mut scenario, maker_key(), world.maker(), b"SN-PLAIN");
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), unit_id, robot_key());
    scenario.next_tx(outsider_key());
    let config = scenario.take_shared<Config>();
    let mut unit_object = scenario.take_shared_by_id<Unit>(unit_id);
    unit::report_firmware(&config, &mut unit_object, hash(2), text(b"1.1"), scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = unit::EDecommissioned)]
fun report_refused_after_decommissioning() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    report_firmware_of_model_as(&mut scenario, robot_key(), &world, hash(2));
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun report_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    world::lock_out_this_version(&mut scenario);
    report_firmware_of_model_as(&mut scenario, robot_key(), &world, hash(2));
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun plain_report_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let (unit_id, _) = world::register_plain_unit(&mut scenario, maker_key(), world.maker(), b"SN-PLAIN");
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), unit_id, robot_key());
    world::lock_out_this_version(&mut scenario);
    scenario.next_tx(robot_key());
    let config = scenario.take_shared<Config>();
    let mut unit_object = scenario.take_shared_by_id<Unit>(unit_id);
    unit::report_firmware(&config, &mut unit_object, hash(2), text(b"1.1"), scenario.ctx());
    abort
}

// ───────────────────────── declined actions ─────────────────────────

#[test]
fun robot_records_declined_actions() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    decline_as(&mut scenario, robot_key(), &world, text(b"enter-zone"), hash(9));
    decline_as(&mut scenario, robot_key(), &world, text(b"lift-over-limit"), vector[]);
    let unit_object = read_unit(&mut scenario, &world);
    assert_eq!(unit_object.declined_action_count(), 2);
    assert_eq!(unit_object.declined_action_signer(0), robot_key());
    ts::return_shared(unit_object);
    scenario.end();
}

#[test, expected_failure(abort_code = unit::ENotRobotKey)]
fun maker_cannot_record_a_declined_action() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    decline_as(&mut scenario, maker_key(), &world, text(b"x"), vector[]);
    abort
}

#[test, expected_failure(abort_code = unit::ENotRobotKey)]
fun revoked_robot_key_cannot_record() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    revoke_key_as(&mut scenario, maker_key(), world.maker(), &world);
    decline_as(&mut scenario, robot_key(), &world, text(b"x"), vector[]);
    abort
}

#[test, expected_failure(abort_code = unit::EDecommissioned)]
fun declined_action_refused_after_decommissioning() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    decline_as(&mut scenario, robot_key(), &world, text(b"x"), vector[]);
    abort
}

#[test, expected_failure(abort_code = config::EBadHash)]
fun declined_action_context_hash_must_be_32_bytes() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    decline_as(&mut scenario, robot_key(), &world, text(b"x"), vector[1, 2]);
    abort
}

#[test, expected_failure(abort_code = config::EEmptyText)]
fun declined_action_needs_a_description() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    decline_as(&mut scenario, robot_key(), &world, text(b""), vector[]);
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun declined_action_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    world::lock_out_this_version(&mut scenario);
    decline_as(&mut scenario, robot_key(), &world, text(b"x"), vector[]);
    abort
}

// ───────────────────────── decommissioning ─────────────────────────

#[test]
fun operator_decommissions_and_the_robot_key_is_revoked() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::set_robot_key(&mut scenario, operator_a_key(), world.operator_a(), world.unit(), robot_key());
    decommission_with_reason(&mut scenario, operator_a_key(), world.operator_a(), &world, text(b"Crash damage"));
    let unit_object = read_unit(&mut scenario, &world);
    assert!(unit_object.is_decommissioned());
    assert_eq!(unit_object.decommission_reason(), text(b"Crash damage"));
    assert!(unit_object.robot_key().is_none());
    assert_eq!(unit_object.robot_key_entry_count(), 2);
    // the fixed fields did not move
    assert_eq!(unit_object.serial_number(), text(b"SN-0001"));
    assert_eq!(unit_object.shipped_firmware_hash(), hash(1));
    assert_eq!(unit_object.maker(), world.maker());
    ts::return_shared(unit_object);
    scenario.end();
}

#[test, expected_failure(abort_code = unit::ENotCustodian)]
fun maker_cannot_decommission_a_sold_unit() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    abort
}

#[test, expected_failure(abort_code = unit::EDecommissioned)]
fun decommissioning_happens_once() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    abort
}

#[test, expected_failure(abort_code = config::EEmptyText)]
fun decommissioning_needs_a_reason() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    decommission_with_reason(&mut scenario, maker_key(), world.maker(), &world, text(b""));
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun decommission_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::lock_out_this_version(&mut scenario);
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    abort
}

// ───────────────────────── the robot's key ends with each custody ─────────────────────────

fun assert_last_key_entry(unit_object: &Unit, expected_set_by: ID, expected_cause: u8, expected_signer: address) {
    let last_index = unit_object.robot_key_entry_count() - 1;
    let (entry_key, entry_set_by, entry_cause, entry_signer) = unit_object.robot_key_entry_at(last_index);
    assert!(entry_key.is_none());
    assert_eq!(entry_set_by, expected_set_by);
    assert_eq!(entry_cause, expected_cause);
    assert_eq!(entry_signer, expected_signer);
}

#[test]
fun accepting_a_unit_revokes_the_previous_robot_key() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    world::sell_to_operator_a(&mut scenario, &world);
    let unit_object = read_unit(&mut scenario, &world);
    assert!(unit_object.robot_key().is_none());
    assert_eq!(unit_object.robot_key_entry_count(), 2);
    let (first_key, _, first_cause, _) = unit_object.robot_key_entry_at(0);
    assert_eq!(first_key, option::some(robot_key()));
    assert_eq!(first_cause, unit::key_set_by_custodian());
    assert_last_key_entry(&unit_object, world.operator_a(), unit::key_revoked_on_new_operator(), operator_a_key());
    ts::return_shared(unit_object);
    scenario.end();
}

#[test, expected_failure(abort_code = unit::ENotRobotKey)]
fun maker_key_set_before_a_sale_cannot_decline_after_it() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), maker_key());
    world::sell_to_operator_a(&mut scenario, &world);
    decline_as(&mut scenario, maker_key(), &world, text(b"Enter the hangar"), hash(9));
    abort
}

#[test, expected_failure(abort_code = unit::ENotRobotKey)]
fun maker_key_set_before_a_sale_cannot_report_firmware_after_it() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), maker_key());
    world::sell_to_operator_a(&mut scenario, &world);
    report_firmware_of_model_as(&mut scenario, maker_key(), &world, hash(9));
    abort
}

#[test, expected_failure(abort_code = unit::ENotRobotKey)]
fun previous_operator_key_ends_when_the_next_operator_accepts() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::set_robot_key(&mut scenario, operator_a_key(), world.operator_a(), world.unit(), robot_key());
    world::nominate(&mut scenario, operator_a_key(), world.operator_a(), world.unit(), world.operator_b());
    world::accept(&mut scenario, operator_b_key(), world.operator_b(), world.unit());
    decline_as(&mut scenario, robot_key(), &world, text(b"Enter the hangar"), hash(9));
    abort
}

#[test]
fun stepping_down_revokes_the_robot_key() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::set_robot_key(&mut scenario, operator_a_key(), world.operator_a(), world.unit(), robot_key());
    release_as(&mut scenario, operator_a_key(), world.operator_a(), &world);
    let unit_object = read_unit(&mut scenario, &world);
    assert!(unit_object.robot_key().is_none());
    assert_eq!(unit_object.robot_key_entry_count(), 2);
    assert_last_key_entry(&unit_object, world.operator_a(), unit::key_revoked_on_step_down(), operator_a_key());
    ts::return_shared(unit_object);
    scenario.end();
}

#[test, expected_failure(abort_code = unit::ENotRobotKey)]
fun departing_operator_key_cannot_decline_after_stepping_down() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    world::set_robot_key(&mut scenario, operator_a_key(), world.operator_a(), world.unit(), operator_a_key());
    release_as(&mut scenario, operator_a_key(), world.operator_a(), &world);
    decline_as(&mut scenario, operator_a_key(), &world, text(b"Enter the hangar"), hash(9));
    abort
}

#[test]
fun a_hand_over_without_a_robot_key_writes_no_key_entry() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    release_as(&mut scenario, operator_a_key(), world.operator_a(), &world);
    let unit_object = read_unit(&mut scenario, &world);
    assert_eq!(unit_object.robot_key_entry_count(), 0);
    ts::return_shared(unit_object);
    scenario.end();
}

#[test]
fun new_operator_keeps_the_same_key_in_the_accepting_transaction() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    world::nominate(&mut scenario, maker_key(), world.maker(), world.unit(), world.operator_a());
    // one transaction: accept, then set the key again
    let (config, mut unit_object) = with_unit(&mut scenario, operator_a_key(), &world);
    let operator_party = party_of(&scenario, world.operator_a());
    unit::accept_operator(&config, &operator_party, &mut unit_object, scenario.ctx());
    unit::set_robot_key(&config, &operator_party, &mut unit_object, robot_key(), text(b""), vector[], scenario.ctx());
    assert_eq!(unit_object.robot_key(), option::some(robot_key()));
    assert_eq!(unit_object.robot_key_entry_count(), 3);
    ts::return_shared(operator_party);
    give_back(config, unit_object);
    decline_as(&mut scenario, robot_key(), &world, text(b"Enter the hangar"), hash(9));
    scenario.end();
}

#[test]
fun decommissioning_records_its_cause_in_the_key_history() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    let unit_object = read_unit(&mut scenario, &world);
    assert_last_key_entry(&unit_object, world.maker(), unit::key_revoked_on_decommission(), maker_key());
    ts::return_shared(unit_object);
    scenario.end();
}

#[test]
fun revoking_by_the_custodian_records_its_cause() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::set_robot_key(&mut scenario, maker_key(), world.maker(), world.unit(), robot_key());
    revoke_key_as(&mut scenario, maker_key(), world.maker(), &world);
    let unit_object = read_unit(&mut scenario, &world);
    assert_last_key_entry(&unit_object, world.maker(), unit::key_revoked_by_custodian(), maker_key());
    ts::return_shared(unit_object);
    scenario.end();
}

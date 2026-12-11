#[test_only]
module robot_registry::unit_records_tests;

use robot_registry::config::{Self, Config};
use robot_registry::party::{Self, Party};
use robot_registry::test_world::{
    Self as world,
    World,
    hash,
    text,
    council,
    maker_key,
    operator_a_key,
    operator_b_key,
    certifier_key,
    certifier_new_key,
    outsider_key
};
use robot_registry::unit::Unit;
use robot_registry::unit_records::{Self, UnitRecords, Certification, Permit};
use std::string::String;
use std::unit_test::assert_eq;
use sui::coin::Coin;
use sui::sui::SUI;
use sui::test_scenario::{Self as ts, Scenario};

const FEE: u64 = 1_000_000;
/// The highest fee the contract allows; helpers that do not test the cap pass it.
const ANY_FEE: u64 = 1_000_000_000;

// ───────────────────────── helpers ─────────────────────────

fun certify_on(
    scenario: &mut Scenario,
    sender: address,
    issuer: ID,
    unit_id: ID,
    records_id: ID,
    payment_value: u64,
    evidence_uri: String,
    evidence_hash: vector<u8>,
    valid_until: u64,
): ID {
    certify_with_max_fee(scenario, sender, issuer, unit_id, records_id, payment_value, evidence_uri, evidence_hash, valid_until, ANY_FEE)
}

fun certify_with_max_fee(
    scenario: &mut Scenario,
    sender: address,
    issuer: ID,
    unit_id: ID,
    records_id: ID,
    payment_value: u64,
    evidence_uri: String,
    evidence_hash: vector<u8>,
    valid_until: u64,
    max_fee: u64,
): ID {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let issuer_party = scenario.take_shared_by_id<Party>(issuer);
    let unit_object = scenario.take_shared_by_id<Unit>(unit_id);
    let mut records = scenario.take_shared_by_id<UnitRecords>(records_id);
    let mut payment = world::coin_of(scenario, payment_value);
    let certification_id = unit_records::issue_certification(
        &config,
        &issuer_party,
        &unit_object,
        &mut records,
        text(b"safety-test"),
        text(b"Passed drop test DT-7"),
        evidence_uri,
        evidence_hash,
        valid_until,
        max_fee,
        &mut payment,
        scenario.ctx(),
    );
    transfer::public_transfer(payment, sender);
    ts::return_shared(config);
    ts::return_shared(issuer_party);
    ts::return_shared(unit_object);
    ts::return_shared(records);
    certification_id
}

fun certify(scenario: &mut Scenario, sender: address, issuer: ID, world: &World): ID {
    certify_on(scenario, sender, issuer, world.unit(), world.records(), FEE, text(b""), vector[], 0)
}

fun revoke_certification_as(scenario: &mut Scenario, sender: address, issuer: ID, certification_id: ID) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let issuer_party = scenario.take_shared_by_id<Party>(issuer);
    let mut certification = scenario.take_shared_by_id<Certification>(certification_id);
    unit_records::revoke_certification(&config, &issuer_party, &mut certification, text(b"Superseded"), scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(issuer_party);
    ts::return_shared(certification);
}

fun permit_on(
    scenario: &mut Scenario,
    sender: address,
    issuer: ID,
    world: &World,
    payment_value: u64,
    valid_from: u64,
    valid_until: u64,
): ID {
    permit_with_max_fee(scenario, sender, issuer, world, payment_value, valid_from, valid_until, ANY_FEE)
}

fun permit_with_max_fee(
    scenario: &mut Scenario,
    sender: address,
    issuer: ID,
    world: &World,
    payment_value: u64,
    valid_from: u64,
    valid_until: u64,
    max_fee: u64,
): ID {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let issuer_party = scenario.take_shared_by_id<Party>(issuer);
    let unit_object = scenario.take_shared_by_id<Unit>(world.unit());
    let mut records = scenario.take_shared_by_id<UnitRecords>(world.records());
    let mut payment = world::coin_of(scenario, payment_value);
    let permit_id = unit_records::issue_permit(
        &config,
        &issuer_party,
        &unit_object,
        &mut records,
        text(b"BVLOS flights, zone 4"),
        text(b"Operating permit 2026-17"),
        text(b"https://authority.example/permits/17"),
        hash(4),
        valid_from,
        valid_until,
        max_fee,
        &mut payment,
        scenario.ctx(),
    );
    transfer::public_transfer(payment, sender);
    ts::return_shared(config);
    ts::return_shared(issuer_party);
    ts::return_shared(unit_object);
    ts::return_shared(records);
    permit_id
}

fun revoke_permit_as(scenario: &mut Scenario, sender: address, issuer: ID, permit_id: ID) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let issuer_party = scenario.take_shared_by_id<Party>(issuer);
    let mut permit = scenario.take_shared_by_id<Permit>(permit_id);
    unit_records::revoke_permit(&config, &issuer_party, &mut permit, text(b""), scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(issuer_party);
    ts::return_shared(permit);
}

fun answer_as(scenario: &mut Scenario, sender: address, author: ID, world: &World, entry_index: u64) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let author_party = scenario.take_shared_by_id<Party>(author);
    let unit_object = scenario.take_shared_by_id<Unit>(world.unit());
    let mut records = scenario.take_shared_by_id<UnitRecords>(world.records());
    unit_records::respond_to_entry(
        &config,
        &author_party,
        &unit_object,
        &mut records,
        entry_index,
        text(b"Disputed: the test rig was miscalibrated"),
        scenario.ctx(),
    );
    ts::return_shared(config);
    ts::return_shared(author_party);
    ts::return_shared(unit_object);
    ts::return_shared(records);
}

fun set_fees(scenario: &mut Scenario, certification_fee: u64, permit_fee: u64) {
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config::set_certification_fee(&mut config, certification_fee, scenario.ctx());
    config::set_permit_fee(&mut config, permit_fee, scenario.ctx());
    ts::return_shared(config);
}

// ───────────────────────── certifications ─────────────────────────

#[test]
fun certifier_certifies_a_unit_it_does_not_own_and_the_fee_reaches_the_council() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let certification_id = certify_on(
        &mut scenario,
        certifier_key(),
        world.certifier(),
        world.unit(),
        world.records(),
        FEE * 3,
        text(b"https://lab.example/reports/7"),
        hash(6),
        5_000_000,
    );
    scenario.next_tx(council());
    let fee_coin = scenario.take_from_address<Coin<SUI>>(council());
    assert_eq!(fee_coin.value(), FEE);
    ts::return_to_address(council(), fee_coin);
    let change = scenario.take_from_address<Coin<SUI>>(certifier_key());
    assert_eq!(change.value(), FEE * 2);
    ts::return_to_address(certifier_key(), change);

    let certification = scenario.take_shared_by_id<Certification>(certification_id);
    assert_eq!(certification.certification_unit(), world.unit());
    assert_eq!(certification.certification_issuer(), world.certifier());
    assert_eq!(certification.certification_signed_by(), certifier_key());
    assert_eq!(certification.certification_fee_paid(), FEE);
    assert!(!certification.is_certification_revoked());
    ts::return_shared(certification);

    let records = world::take_records(&scenario, world.records());
    assert_eq!(records.unit_of(), world.unit());
    assert_eq!(records.entry_count(), 1);
    let (kind, record, author, responds_to) = records.entry_at(0);
    assert_eq!(kind, unit_records::entry_kind_certification());
    assert_eq!(record, option::some(certification_id));
    assert_eq!(author, world.certifier());
    assert!(responds_to.is_none());
    assert_eq!(records.author_entry_count(world.certifier()), 1);
    assert_eq!(records.author_entry_at(world.certifier(), 0), 0);
    assert_eq!(records.author_entry_count(world.outsider()), 0);
    ts::return_shared(records);
    scenario.end();
}

#[test]
fun entries_stay_grouped_by_author_under_spam() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    certify(&mut scenario, outsider_key(), world.outsider(), &world);
    certify(&mut scenario, certifier_key(), world.certifier(), &world);
    certify(&mut scenario, outsider_key(), world.outsider(), &world);
    certify(&mut scenario, outsider_key(), world.outsider(), &world);
    certify(&mut scenario, certifier_key(), world.certifier(), &world);
    scenario.next_tx(maker_key());
    let records = world::take_records(&scenario, world.records());
    assert_eq!(records.entry_count(), 5);
    assert_eq!(records.author_entry_count(world.certifier()), 2);
    assert_eq!(records.author_entry_at(world.certifier(), 0), 1);
    assert_eq!(records.author_entry_at(world.certifier(), 1), 4);
    assert_eq!(records.author_entry_count(world.outsider()), 3);
    ts::return_shared(records);
    scenario.end();
}

#[test]
fun the_maker_may_certify_its_own_unit_for_example_a_recall() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    certify(&mut scenario, maker_key(), world.maker(), &world);
    scenario.end();
}

#[test]
fun a_decommissioned_unit_can_still_be_certified() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    certify(&mut scenario, certifier_key(), world.certifier(), &world);
    scenario.end();
}

#[test]
fun with_a_zero_fee_nothing_is_taken() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    set_fees(&mut scenario, 0, 0);
    certify_on(&mut scenario, certifier_key(), world.certifier(), world.unit(), world.records(), 0, text(b""), vector[], 0);
    scenario.next_tx(council());
    assert!(!ts::has_most_recent_for_address<Coin<SUI>>(council()));
    scenario.end();
}

#[test, expected_failure(abort_code = unit_records::EFeeTooLow)]
fun certification_refused_when_the_fee_is_short() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    certify_on(&mut scenario, certifier_key(), world.certifier(), world.unit(), world.records(), FEE - 1, text(b""), vector[], 0);
    abort
}

#[test, expected_failure(abort_code = party::ENotController)]
fun outsider_cannot_certify_in_the_labs_name() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    certify(&mut scenario, outsider_key(), world.certifier(), &world);
    abort
}

#[test, expected_failure(abort_code = unit_records::EWrongRecords)]
fun certification_cannot_land_on_another_units_records() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let (_, other_records) = world::register_plain_unit(&mut scenario, maker_key(), world.maker(), b"SN-0002");
    certify_on(&mut scenario, certifier_key(), world.certifier(), world.unit(), other_records, FEE, text(b""), vector[], 0);
    abort
}

#[test, expected_failure(abort_code = unit_records::EInvalidWindow)]
fun certification_cannot_expire_before_it_is_issued() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::next_tx_at(&mut scenario, 10_000);
    certify_on(&mut scenario, certifier_key(), world.certifier(), world.unit(), world.records(), FEE, text(b""), vector[], 9_000);
    abort
}

#[test, expected_failure(abort_code = config::EEvidenceIncomplete)]
fun certification_evidence_needs_both_link_and_hash() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    certify_on(&mut scenario, certifier_key(), world.certifier(), world.unit(), world.records(), FEE, text(b"https://lab.example"), vector[], 0);
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun issue_certification_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::lock_out_this_version(&mut scenario);
    certify(&mut scenario, certifier_key(), world.certifier(), &world);
    abort
}

#[test]
fun only_the_issuer_revokes_with_whatever_key_controls_it_now() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let certification_id = certify(&mut scenario, certifier_key(), world.certifier(), &world);
    // the lab rotates its key
    scenario.next_tx(certifier_key());
    let config = scenario.take_shared<Config>();
    let mut lab = scenario.take_shared_by_id<Party>(world.certifier());
    party::propose_controller(&config, &mut lab, certifier_new_key(), scenario.ctx());
    ts::return_shared(lab);
    ts::return_shared(config);
    scenario.next_tx(certifier_new_key());
    let config = scenario.take_shared<Config>();
    let mut lab = scenario.take_shared_by_id<Party>(world.certifier());
    party::accept_controller(&config, &mut lab, scenario.ctx());
    ts::return_shared(lab);
    ts::return_shared(config);
    revoke_certification_as(&mut scenario, certifier_new_key(), world.certifier(), certification_id);
    scenario.next_tx(maker_key());
    let certification = scenario.take_shared_by_id<Certification>(certification_id);
    assert!(certification.is_certification_revoked());
    assert_eq!(certification.certification_revoked_by(), option::some(certifier_new_key()));
    ts::return_shared(certification);
    scenario.end();
}

#[test, expected_failure(abort_code = unit_records::ENotIssuer)]
fun maker_cannot_revoke_a_labs_certification() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let certification_id = certify(&mut scenario, certifier_key(), world.certifier(), &world);
    revoke_certification_as(&mut scenario, maker_key(), world.maker(), certification_id);
    abort
}

#[test, expected_failure(abort_code = party::ENotController)]
fun maker_cannot_revoke_by_passing_the_labs_party() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let certification_id = certify(&mut scenario, certifier_key(), world.certifier(), &world);
    revoke_certification_as(&mut scenario, maker_key(), world.certifier(), certification_id);
    abort
}

#[test, expected_failure(abort_code = unit_records::EAlreadyRevoked)]
fun a_certification_is_revoked_once() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let certification_id = certify(&mut scenario, certifier_key(), world.certifier(), &world);
    revoke_certification_as(&mut scenario, certifier_key(), world.certifier(), certification_id);
    revoke_certification_as(&mut scenario, certifier_key(), world.certifier(), certification_id);
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun revoke_certification_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let certification_id = certify(&mut scenario, certifier_key(), world.certifier(), &world);
    world::lock_out_this_version(&mut scenario);
    revoke_certification_as(&mut scenario, certifier_key(), world.certifier(), certification_id);
    abort
}

// ───────────────────────── permits ─────────────────────────

#[test]
fun authority_issues_a_permit_with_a_window_and_its_own_fee() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    set_fees(&mut scenario, FEE, FEE * 2);
    world::next_tx_at(&mut scenario, 10_000);
    let permit_id = permit_on(&mut scenario, certifier_key(), world.certifier(), &world, FEE * 2, 20_000, 30_000);
    scenario.next_tx(council());
    let fee_coin = scenario.take_from_address<Coin<SUI>>(council());
    assert_eq!(fee_coin.value(), FEE * 2);
    ts::return_to_address(council(), fee_coin);
    // before the window
    let permit = scenario.take_shared_by_id<Permit>(permit_id);
    assert_eq!(permit.permit_issuer(), world.certifier());
    assert!(!permit.is_permit_in_force());
    ts::return_shared(permit);
    // inside the window
    world::next_tx_at(&mut scenario, 25_000);
    let permit = scenario.take_shared_by_id<Permit>(permit_id);
    assert!(permit.is_permit_in_force());
    ts::return_shared(permit);
    // after it lapses
    world::next_tx_at(&mut scenario, 30_000);
    let permit = scenario.take_shared_by_id<Permit>(permit_id);
    assert!(!permit.is_permit_in_force());
    ts::return_shared(permit);
    let records = world::take_records(&scenario, world.records());
    let (kind, record, _, _) = records.entry_at(0);
    assert_eq!(kind, unit_records::entry_kind_permit());
    assert_eq!(record, option::some(permit_id));
    ts::return_shared(records);
    scenario.end();
}

#[test, expected_failure(abort_code = unit_records::EFeeTooLow)]
fun permit_refused_when_the_permit_fee_is_short() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    set_fees(&mut scenario, FEE, FEE * 2);
    permit_on(&mut scenario, certifier_key(), world.certifier(), &world, FEE * 2 - 1, 0, 1_000_000);
    abort
}

#[test, expected_failure(abort_code = unit_records::EInvalidWindow)]
fun permit_must_end_after_it_starts() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    permit_on(&mut scenario, certifier_key(), world.certifier(), &world, FEE, 50_000, 50_000);
    abort
}

#[test, expected_failure(abort_code = unit_records::EInvalidWindow)]
fun permit_cannot_be_issued_already_lapsed() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::next_tx_at(&mut scenario, 10_000);
    permit_on(&mut scenario, certifier_key(), world.certifier(), &world, FEE, 0, 9_000);
    abort
}

#[test, expected_failure(abort_code = unit_records::EDecommissioned)]
fun no_permit_for_a_decommissioned_unit() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::decommission(&mut scenario, maker_key(), world.maker(), world.unit());
    permit_on(&mut scenario, certifier_key(), world.certifier(), &world, FEE, 0, 1_000_000);
    abort
}

#[test, expected_failure(abort_code = party::ENotController)]
fun outsider_cannot_issue_a_permit_in_the_authoritys_name() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    permit_on(&mut scenario, outsider_key(), world.certifier(), &world, FEE, 0, 1_000_000);
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun issue_permit_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::lock_out_this_version(&mut scenario);
    permit_on(&mut scenario, certifier_key(), world.certifier(), &world, FEE, 0, 1_000_000);
    abort
}

#[test]
fun issuer_revokes_its_permit() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let permit_id = permit_on(&mut scenario, certifier_key(), world.certifier(), &world, FEE, 0, 1_000_000);
    revoke_permit_as(&mut scenario, certifier_key(), world.certifier(), permit_id);
    scenario.next_tx(maker_key());
    let permit = scenario.take_shared_by_id<Permit>(permit_id);
    assert!(permit.is_permit_revoked());
    assert!(!permit.is_permit_in_force());
    ts::return_shared(permit);
    scenario.end();
}

#[test, expected_failure(abort_code = unit_records::ENotIssuer)]
fun operator_cannot_revoke_a_permit() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    world::sell_to_operator_a(&mut scenario, &world);
    let permit_id = permit_on(&mut scenario, certifier_key(), world.certifier(), &world, FEE, 0, 1_000_000);
    revoke_permit_as(&mut scenario, operator_a_key(), world.operator_a(), permit_id);
    abort
}

#[test, expected_failure(abort_code = party::ENotController)]
fun stranger_cannot_revoke_a_permit_with_the_issuers_party() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let permit_id = permit_on(&mut scenario, certifier_key(), world.certifier(), &world, FEE, 0, 1_000_000);
    revoke_permit_as(&mut scenario, outsider_key(), world.certifier(), permit_id);
    abort
}

#[test, expected_failure(abort_code = unit_records::EAlreadyRevoked)]
fun a_permit_is_revoked_once() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let permit_id = permit_on(&mut scenario, certifier_key(), world.certifier(), &world, FEE, 0, 1_000_000);
    revoke_permit_as(&mut scenario, certifier_key(), world.certifier(), permit_id);
    revoke_permit_as(&mut scenario, certifier_key(), world.certifier(), permit_id);
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun revoke_permit_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let permit_id = permit_on(&mut scenario, certifier_key(), world.certifier(), &world, FEE, 0, 1_000_000);
    world::lock_out_this_version(&mut scenario);
    revoke_permit_as(&mut scenario, certifier_key(), world.certifier(), permit_id);
    abort
}

// ───────────────────────── answers ─────────────────────────

#[test]
fun maker_and_current_operator_answer_a_record() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    certify(&mut scenario, certifier_key(), world.certifier(), &world);
    answer_as(&mut scenario, maker_key(), world.maker(), &world, 0);
    world::sell_to_operator_a(&mut scenario, &world);
    answer_as(&mut scenario, operator_a_key(), world.operator_a(), &world, 0);
    scenario.next_tx(maker_key());
    let records = world::take_records(&scenario, world.records());
    assert_eq!(records.entry_count(), 3);
    let (kind, record, author, responds_to) = records.entry_at(1);
    assert_eq!(kind, unit_records::entry_kind_answer());
    assert!(record.is_none());
    assert_eq!(author, world.maker());
    assert_eq!(responds_to, option::some(0));
    assert_eq!(records.author_entry_count(world.operator_a()), 1);
    ts::return_shared(records);
    scenario.end();
}

#[test, expected_failure(abort_code = unit_records::ENotMakerOrOperator)]
fun former_operator_cannot_answer() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    certify(&mut scenario, certifier_key(), world.certifier(), &world);
    world::sell_to_operator_a(&mut scenario, &world);
    world::nominate(&mut scenario, operator_a_key(), world.operator_a(), world.unit(), world.operator_b());
    world::accept(&mut scenario, operator_b_key(), world.operator_b(), world.unit());
    answer_as(&mut scenario, operator_a_key(), world.operator_a(), &world, 0);
    abort
}

#[test, expected_failure(abort_code = unit_records::ENotMakerOrOperator)]
fun outsider_cannot_answer() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    certify(&mut scenario, certifier_key(), world.certifier(), &world);
    answer_as(&mut scenario, outsider_key(), world.outsider(), &world, 0);
    abort
}

#[test, expected_failure(abort_code = party::ENotController)]
fun outsider_cannot_answer_with_the_makers_party() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    certify(&mut scenario, certifier_key(), world.certifier(), &world);
    answer_as(&mut scenario, outsider_key(), world.maker(), &world, 0);
    abort
}

#[test, expected_failure(abort_code = unit_records::ENoSuchEntry)]
fun cannot_answer_an_entry_that_does_not_exist() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    answer_as(&mut scenario, maker_key(), world.maker(), &world, 0);
    abort
}

#[test, expected_failure(abort_code = unit_records::EWrongRecords)]
fun answer_must_use_the_units_own_records() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    let (_, other_records) = world::register_plain_unit(&mut scenario, maker_key(), world.maker(), b"SN-0002");
    certify(&mut scenario, certifier_key(), world.certifier(), &world);
    scenario.next_tx(maker_key());
    let config = scenario.take_shared<Config>();
    let maker_party = scenario.take_shared_by_id<Party>(world.maker());
    let unit_object = scenario.take_shared_by_id<Unit>(world.unit());
    let mut records = scenario.take_shared_by_id<UnitRecords>(other_records);
    unit_records::respond_to_entry(&config, &maker_party, &unit_object, &mut records, 0, text(b"x"), scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun respond_refused_on_old_version() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    certify(&mut scenario, certifier_key(), world.certifier(), &world);
    world::lock_out_this_version(&mut scenario);
    answer_as(&mut scenario, maker_key(), world.maker(), &world, 0);
    abort
}

// ───────────────────────── the caller caps the fee ─────────────────────────

#[test]
fun certification_passes_when_the_fee_equals_the_cap() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    certify_with_max_fee(&mut scenario, certifier_key(), world.certifier(), world.unit(), world.records(), FEE, text(b""), vector[], 0, FEE);
    scenario.end();
}

#[test]
fun certification_passes_when_the_fee_is_below_the_cap() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    set_fees(&mut scenario, FEE / 2, FEE);
    certify_with_max_fee(&mut scenario, certifier_key(), world.certifier(), world.unit(), world.records(), FEE, text(b""), vector[], 0, FEE);
    scenario.next_tx(world::council());
    let fee_coin = scenario.take_from_address<Coin<SUI>>(world::council());
    assert_eq!(fee_coin.value(), FEE / 2);
    ts::return_to_address(world::council(), fee_coin);
    scenario.end();
}

#[test, expected_failure(abort_code = unit_records::EFeeAboveMaximum)]
fun certification_refused_when_the_fee_was_raised_above_the_cap() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    // the certifier built its call at the old fee; the council raised it first
    set_fees(&mut scenario, FEE + 1, FEE);
    certify_with_max_fee(&mut scenario, certifier_key(), world.certifier(), world.unit(), world.records(), FEE * 10, text(b""), vector[], 0, FEE);
    abort
}

#[test]
fun permit_passes_when_the_fee_equals_the_cap() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    permit_with_max_fee(&mut scenario, certifier_key(), world.certifier(), &world, FEE, 0, 1_000_000, FEE);
    scenario.end();
}

#[test]
fun permit_passes_when_the_fee_is_below_the_cap() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    set_fees(&mut scenario, FEE, 0);
    permit_with_max_fee(&mut scenario, certifier_key(), world.certifier(), &world, FEE, 0, 1_000_000, FEE);
    scenario.end();
}

#[test, expected_failure(abort_code = unit_records::EFeeAboveMaximum)]
fun permit_refused_when_the_fee_was_raised_above_the_cap() {
    let mut scenario = world::begin();
    let world = world::setup(&mut scenario);
    set_fees(&mut scenario, FEE, FEE * 3);
    permit_with_max_fee(&mut scenario, certifier_key(), world.certifier(), &world, FEE * 10, 0, 1_000_000, FEE * 2);
    abort
}

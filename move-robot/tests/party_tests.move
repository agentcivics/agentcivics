#[test_only]
module robot_registry::party_tests;

use robot_registry::config::{Self, Config};
use robot_registry::party::{Self, Party, Directory};
use robot_registry::test_world::{Self as world, certifier_key, certifier_new_key, outsider_key, text, long_text};
use std::unit_test::assert_eq;
use sui::test_scenario as ts;

#[test]
fun anyone_creates_a_party_and_controls_it() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Test Lab One");
    scenario.next_tx(certifier_key());
    let party_object = scenario.take_shared_by_id<Party>(lab);
    assert_eq!(party_object.controller(), certifier_key());
    assert_eq!(party_object.name(), text(b"Test Lab One"));
    assert_eq!(party_object.website(), text(b"example.org"));
    assert_eq!(party_object.controller_count(), 1);
    assert_eq!(party_object.controller_at(0), certifier_key());
    assert_eq!(party_object.profile_count(), 1);
    assert_eq!(party_object.unit_count(), 0);
    assert_eq!(party_object.model_count(), 0);
    let directory = scenario.take_shared<Directory>();
    assert_eq!(directory.party_count(), 1);
    assert_eq!(directory.party_at(0), lab);
    ts::return_shared(directory);
    ts::return_shared(party_object);
    scenario.end();
}

#[test, expected_failure(abort_code = config::EEmptyText)]
fun party_name_cannot_be_empty() {
    let mut scenario = world::begin();
    scenario.next_tx(outsider_key());
    let config = scenario.take_shared<Config>();
    let mut directory = scenario.take_shared<Directory>();
    party::create_party(&config, &mut directory, text(b""), text(b""), scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::ETextTooLong)]
fun party_name_capped_at_280_bytes() {
    let mut scenario = world::begin();
    scenario.next_tx(outsider_key());
    let config = scenario.take_shared<Config>();
    let mut directory = scenario.take_shared<Directory>();
    party::create_party(&config, &mut directory, long_text(281), text(b""), scenario.ctx());
    abort
}

#[test]
fun party_name_of_exactly_280_bytes_is_accepted() {
    let mut scenario = world::begin();
    scenario.next_tx(outsider_key());
    let config = scenario.take_shared<Config>();
    let mut directory = scenario.take_shared<Directory>();
    party::create_party(&config, &mut directory, long_text(280), long_text(280), scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(directory);
    scenario.end();
}

#[test, expected_failure(abort_code = config::ETextTooLong)]
fun party_website_capped_at_280_bytes() {
    let mut scenario = world::begin();
    scenario.next_tx(outsider_key());
    let config = scenario.take_shared<Config>();
    let mut directory = scenario.take_shared<Directory>();
    party::create_party(&config, &mut directory, text(b"Lab"), long_text(281), scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun create_party_refused_on_old_version() {
    let mut scenario = world::begin();
    world::lock_out_this_version(&mut scenario);
    world::create_party(&mut scenario, outsider_key(), b"Lab");
    abort
}

// ── controller hand-over ──

fun propose(scenario: &mut ts::Scenario, sender: address, party_id: ID, proposed: address) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let mut party_object = scenario.take_shared_by_id<Party>(party_id);
    party::propose_controller(&config, &mut party_object, proposed, scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(party_object);
}

fun accept(scenario: &mut ts::Scenario, sender: address, party_id: ID) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let mut party_object = scenario.take_shared_by_id<Party>(party_id);
    party::accept_controller(&config, &mut party_object, scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(party_object);
}

#[test]
fun controller_moves_in_two_steps_and_history_keeps_both() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    propose(&mut scenario, certifier_key(), lab, certifier_new_key());
    accept(&mut scenario, certifier_new_key(), lab);
    scenario.next_tx(certifier_new_key());
    let party_object = scenario.take_shared_by_id<Party>(lab);
    assert_eq!(party_object.controller(), certifier_new_key());
    assert!(party_object.pending_controller().is_none());
    assert_eq!(party_object.controller_count(), 2);
    assert_eq!(party_object.controller_at(0), certifier_key());
    assert_eq!(party_object.controller_at(1), certifier_new_key());
    ts::return_shared(party_object);
    scenario.end();
}

#[test, expected_failure(abort_code = party::ENotController)]
fun old_key_loses_control_after_handover() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    propose(&mut scenario, certifier_key(), lab, certifier_new_key());
    accept(&mut scenario, certifier_new_key(), lab);
    propose(&mut scenario, certifier_key(), lab, certifier_key());
    abort
}

#[test, expected_failure(abort_code = party::ENotController)]
fun outsider_cannot_propose_a_controller() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    propose(&mut scenario, outsider_key(), lab, outsider_key());
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun propose_controller_refused_on_old_version() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    world::lock_out_this_version(&mut scenario);
    propose(&mut scenario, certifier_key(), lab, certifier_new_key());
    abort
}

#[test, expected_failure(abort_code = party::ENotPendingController)]
fun outsider_cannot_accept_a_controller_handover() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    propose(&mut scenario, certifier_key(), lab, certifier_new_key());
    accept(&mut scenario, outsider_key(), lab);
    abort
}

#[test, expected_failure(abort_code = party::ENoPendingHandover)]
fun accept_controller_without_proposal() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    accept(&mut scenario, certifier_new_key(), lab);
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun accept_controller_refused_on_old_version() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    propose(&mut scenario, certifier_key(), lab, certifier_new_key());
    world::lock_out_this_version(&mut scenario);
    accept(&mut scenario, certifier_new_key(), lab);
    abort
}

fun cancel(scenario: &mut ts::Scenario, sender: address, party_id: ID) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let mut party_object = scenario.take_shared_by_id<Party>(party_id);
    party::cancel_controller_handover(&config, &mut party_object, scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(party_object);
}

#[test, expected_failure(abort_code = party::ENoPendingHandover)]
fun cancelled_handover_cannot_be_accepted() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    propose(&mut scenario, certifier_key(), lab, certifier_new_key());
    cancel(&mut scenario, certifier_key(), lab);
    accept(&mut scenario, certifier_new_key(), lab);
    abort
}

#[test, expected_failure(abort_code = party::ENoPendingHandover)]
fun cancel_controller_handover_without_one() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    cancel(&mut scenario, certifier_key(), lab);
    abort
}

#[test, expected_failure(abort_code = party::ENotController)]
fun proposed_controller_cannot_cancel() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    propose(&mut scenario, certifier_key(), lab, certifier_new_key());
    cancel(&mut scenario, certifier_new_key(), lab);
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun cancel_controller_handover_refused_on_old_version() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    propose(&mut scenario, certifier_key(), lab, certifier_new_key());
    world::lock_out_this_version(&mut scenario);
    cancel(&mut scenario, certifier_key(), lab);
    abort
}

// ── profile ──

fun update(scenario: &mut ts::Scenario, sender: address, party_id: ID, name: std::string::String) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let mut party_object = scenario.take_shared_by_id<Party>(party_id);
    party::update_profile(&config, &mut party_object, name, text(b"lab.example"), scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(party_object);
}

#[test]
fun controller_updates_profile_and_history_keeps_the_old_one() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    update(&mut scenario, certifier_key(), lab, text(b"Lab Renamed"));
    scenario.next_tx(certifier_key());
    let party_object = scenario.take_shared_by_id<Party>(lab);
    assert_eq!(party_object.name(), text(b"Lab Renamed"));
    assert_eq!(party_object.website(), text(b"lab.example"));
    assert_eq!(party_object.profile_count(), 2);
    ts::return_shared(party_object);
    scenario.end();
}

#[test, expected_failure(abort_code = party::ENotController)]
fun outsider_cannot_update_profile() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    update(&mut scenario, outsider_key(), lab, text(b"Hijacked"));
    abort
}

#[test, expected_failure(abort_code = config::EEmptyText)]
fun profile_name_cannot_be_emptied() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    update(&mut scenario, certifier_key(), lab, text(b""));
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun update_profile_refused_on_old_version() {
    let mut scenario = world::begin();
    let lab = world::create_party(&mut scenario, certifier_key(), b"Lab");
    world::lock_out_this_version(&mut scenario);
    update(&mut scenario, certifier_key(), lab, text(b"Lab 2"));
    abort
}

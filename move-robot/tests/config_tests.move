#[test_only]
module robot_registry::config_tests;

use robot_registry::config::{Self, Config};
use robot_registry::test_world::{Self as world, council, outsider_key};
use std::unit_test::assert_eq;
use sui::test_scenario as ts;

const NEW_COUNCIL: address = @0xC1;

#[test]
fun init_makes_the_publisher_admin_with_default_fees() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let config = scenario.take_shared<Config>();
    assert_eq!(config.admin(), council());
    assert_eq!(config.version(), config::package_version());
    assert_eq!(config.certification_fee(), 1_000_000);
    assert_eq!(config.permit_fee(), 1_000_000);
    assert!(config.pending_admin().is_none());
    assert_eq!(config::max_text_bytes(), 280);
    ts::return_shared(config);
    scenario.end();
}

// ── admin hand-over ──

#[test]
fun admin_handover_in_two_steps() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.propose_admin(NEW_COUNCIL, scenario.ctx());
    assert_eq!(config.pending_admin(), option::some(NEW_COUNCIL));
    assert_eq!(config.admin(), council());
    ts::return_shared(config);

    scenario.next_tx(NEW_COUNCIL);
    let mut config = scenario.take_shared<Config>();
    config.accept_admin(scenario.ctx());
    assert_eq!(config.admin(), NEW_COUNCIL);
    assert!(config.pending_admin().is_none());
    ts::return_shared(config);
    scenario.end();
}

#[test, expected_failure(abort_code = config::ENotAdmin)]
fun outsider_cannot_propose_admin() {
    let mut scenario = world::begin();
    scenario.next_tx(outsider_key());
    let mut config = scenario.take_shared<Config>();
    config.propose_admin(outsider_key(), scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun propose_admin_refused_on_old_version() {
    let mut scenario = world::begin();
    world::lock_out_this_version(&mut scenario);
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.propose_admin(NEW_COUNCIL, scenario.ctx());
    abort
}

#[test]
fun admin_cancels_a_handover() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.propose_admin(NEW_COUNCIL, scenario.ctx());
    config.cancel_admin_handover(scenario.ctx());
    assert!(config.pending_admin().is_none());
    ts::return_shared(config);
    scenario.end();
}

#[test, expected_failure(abort_code = config::ENoPendingHandover)]
fun cancel_admin_handover_without_one() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.cancel_admin_handover(scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::ENotAdmin)]
fun proposed_admin_cannot_cancel() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.propose_admin(NEW_COUNCIL, scenario.ctx());
    ts::return_shared(config);
    scenario.next_tx(NEW_COUNCIL);
    let mut config = scenario.take_shared<Config>();
    config.cancel_admin_handover(scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun cancel_admin_handover_refused_on_old_version() {
    let mut scenario = world::begin();
    world::lock_out_this_version(&mut scenario);
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.cancel_admin_handover(scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::ENoPendingHandover)]
fun accept_admin_without_proposal() {
    let mut scenario = world::begin();
    scenario.next_tx(NEW_COUNCIL);
    let mut config = scenario.take_shared<Config>();
    config.accept_admin(scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::ENotPendingAdmin)]
fun outsider_cannot_accept_admin() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.propose_admin(NEW_COUNCIL, scenario.ctx());
    ts::return_shared(config);
    scenario.next_tx(outsider_key());
    let mut config = scenario.take_shared<Config>();
    config.accept_admin(scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun accept_admin_refused_on_old_version() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.propose_admin(NEW_COUNCIL, scenario.ctx());
    ts::return_shared(config);
    world::lock_out_this_version(&mut scenario);
    scenario.next_tx(NEW_COUNCIL);
    let mut config = scenario.take_shared<Config>();
    config.accept_admin(scenario.ctx());
    abort
}

// ── fees ──

#[test]
fun council_sets_both_fees() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.set_certification_fee(5, scenario.ctx());
    config.set_permit_fee(1_000_000_000, scenario.ctx());
    assert_eq!(config.certification_fee(), 5);
    assert_eq!(config.permit_fee(), 1_000_000_000);
    config.set_certification_fee(0, scenario.ctx());
    assert_eq!(config.certification_fee(), 0);
    ts::return_shared(config);
    scenario.end();
}

#[test, expected_failure(abort_code = config::ENotAdmin)]
fun outsider_cannot_set_certification_fee() {
    let mut scenario = world::begin();
    scenario.next_tx(outsider_key());
    let mut config = scenario.take_shared<Config>();
    config.set_certification_fee(0, scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::EFeeTooHigh)]
fun certification_fee_capped_at_one_sui() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.set_certification_fee(1_000_000_001, scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun set_certification_fee_refused_on_old_version() {
    let mut scenario = world::begin();
    world::lock_out_this_version(&mut scenario);
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.set_certification_fee(0, scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::ENotAdmin)]
fun outsider_cannot_set_permit_fee() {
    let mut scenario = world::begin();
    scenario.next_tx(outsider_key());
    let mut config = scenario.take_shared<Config>();
    config.set_permit_fee(0, scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::EFeeTooHigh)]
fun permit_fee_capped_at_one_sui() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.set_permit_fee(1_000_000_001, scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::EWrongVersion)]
fun set_permit_fee_refused_on_old_version() {
    let mut scenario = world::begin();
    world::lock_out_this_version(&mut scenario);
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.set_permit_fee(0, scenario.ctx());
    abort
}

// ── migrate ──

#[test]
fun council_migrates_an_older_config() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config::set_version_for_testing(&mut config, config::package_version() - 1);
    config::migrate_for_testing(&mut config, scenario.ctx());
    assert_eq!(config.version(), config::package_version());
    ts::return_shared(config);
    scenario.end();
}

#[test, expected_failure(abort_code = config::ENotAdmin)]
fun outsider_cannot_migrate() {
    let mut scenario = world::begin();
    scenario.next_tx(outsider_key());
    let mut config = scenario.take_shared<Config>();
    config::set_version_for_testing(&mut config, config::package_version() - 1);
    config::migrate_for_testing(&mut config, scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::EAlreadyMigrated)]
fun migrate_twice_is_refused() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config::migrate_for_testing(&mut config, scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::EAlreadyMigrated)]
fun an_older_package_cannot_migrate_back() {
    let mut scenario = world::begin();
    world::lock_out_this_version(&mut scenario);
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config::migrate_for_testing(&mut config, scenario.ctx());
    abort
}

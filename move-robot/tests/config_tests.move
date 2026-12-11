#[test_only]
module robot_registry::config_tests;

use robot_registry::config::{Self, Config};
use robot_registry::test_world::{Self as world, council, outsider_key};
use std::unit_test::assert_eq;
use sui::package::{Self, UpgradeCap};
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

// ── the upgrade right lives in Config ──

fun upgrade_as(scenario: &mut ts::Scenario, sender: address) {
    scenario.next_tx(sender);
    let mut config = scenario.take_shared<Config>();
    let ticket = config.authorize_upgrade(package::compatible_policy(), x"0102", scenario.ctx());
    let receipt = package::test_upgrade(ticket);
    config.commit_upgrade(receipt, scenario.ctx());
    ts::return_shared(config);
}

fun hand_admin_to(scenario: &mut ts::Scenario, new_admin: address) {
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.propose_admin(new_admin, scenario.ctx());
    ts::return_shared(config);
    scenario.next_tx(new_admin);
    let mut config = scenario.take_shared<Config>();
    config.accept_admin(scenario.ctx());
    ts::return_shared(config);
}

#[test]
fun setup_keeps_this_packages_cap_inside_config() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let config = scenario.take_shared<Config>();
    assert_eq!(config.package_version_number(), 1);
    assert_eq!(config.upgrade_policy(), package::compatible_policy());
    assert_eq!(config.latest_package().to_address(), config::test_package_address());
    ts::return_shared(config);
    // the cap is not loose anywhere: the publisher holds no UpgradeCap
    assert!(!ts::has_most_recent_for_address<UpgradeCap>(council()));
    scenario.end();
}

fun publish_without_deposit(): ts::Scenario {
    let mut scenario = ts::begin(council());
    config::init_without_upgrade_cap_for_testing(scenario.ctx());
    scenario
}

fun deposit_as(scenario: &mut ts::Scenario, sender: address, cap_package: address) {
    scenario.next_tx(sender);
    let mut config = scenario.take_shared<Config>();
    let upgrade_cap = package::test_publish(object::id_from_address(cap_package), scenario.ctx());
    config.deposit_upgrade_cap(upgrade_cap, scenario.ctx());
    ts::return_shared(config);
}

#[test]
fun right_after_publishing_no_cap_is_deposited() {
    let mut scenario = publish_without_deposit();
    scenario.next_tx(council());
    let config = scenario.take_shared<Config>();
    assert!(!config.is_upgrade_cap_deposited());
    assert_eq!(config.admin(), council());
    ts::return_shared(config);
    scenario.end();
}

#[test, expected_failure(abort_code = config::EUpgradeCapNotDeposited)]
fun the_registry_is_closed_until_the_cap_is_deposited() {
    let mut scenario = publish_without_deposit();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.set_certification_fee(0, scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::EUpgradeCapNotDeposited)]
fun no_upgrade_before_the_cap_is_deposited() {
    let mut scenario = publish_without_deposit();
    upgrade_as(&mut scenario, council());
    abort
}

#[test]
fun admin_deposits_this_packages_cap() {
    let mut scenario = publish_without_deposit();
    deposit_as(&mut scenario, council(), @robot_registry);
    scenario.next_tx(council());
    let config = scenario.take_shared<Config>();
    assert!(config.is_upgrade_cap_deposited());
    assert_eq!(config.package_version_number(), 1);
    assert_eq!(config.latest_package().to_address(), @robot_registry);
    ts::return_shared(config);
    scenario.end();
}

#[test, expected_failure(abort_code = config::ENotAdmin)]
fun only_the_admin_deposits_the_cap() {
    let mut scenario = publish_without_deposit();
    deposit_as(&mut scenario, outsider_key(), @robot_registry);
    abort
}

#[test, expected_failure(abort_code = config::ENotThisPackage)]
fun deposit_refuses_another_packages_cap() {
    let mut scenario = publish_without_deposit();
    deposit_as(&mut scenario, council(), @0xF00D);
    abort
}

#[test, expected_failure(abort_code = config::EUpgradeCapAlreadyDeposited)]
fun the_cap_is_deposited_once() {
    let mut scenario = publish_without_deposit();
    deposit_as(&mut scenario, council(), @robot_registry);
    deposit_as(&mut scenario, council(), @robot_registry);
    abort
}

#[test]
fun admin_upgrades_through_config() {
    let mut scenario = world::begin();
    upgrade_as(&mut scenario, council());
    scenario.next_tx(council());
    let config = scenario.take_shared<Config>();
    assert_eq!(config.package_version_number(), 2);
    assert!(config.latest_package().to_address() != config::test_package_address());
    ts::return_shared(config);
    scenario.end();
}

#[test, expected_failure(abort_code = config::ENotAdmin)]
fun outsider_cannot_authorize_an_upgrade() {
    let mut scenario = world::begin();
    upgrade_as(&mut scenario, outsider_key());
    abort
}

#[test, expected_failure(abort_code = config::ENotAdmin)]
fun outsider_cannot_commit_an_upgrade() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    let ticket = config.authorize_upgrade(package::compatible_policy(), x"0102", scenario.ctx());
    let receipt = package::test_upgrade(ticket);
    scenario.next_tx(outsider_key());
    config.commit_upgrade(receipt, scenario.ctx());
    abort
}

#[test, expected_failure(abort_code = config::ENotAdmin)]
fun former_admin_cannot_upgrade_after_a_handover() {
    let mut scenario = world::begin();
    hand_admin_to(&mut scenario, NEW_COUNCIL);
    upgrade_as(&mut scenario, council());
    abort
}

#[test]
fun the_upgrade_right_moves_with_the_admin_role() {
    let mut scenario = world::begin();
    hand_admin_to(&mut scenario, NEW_COUNCIL);
    upgrade_as(&mut scenario, NEW_COUNCIL);
    scenario.end();
}

#[test, expected_failure(abort_code = config::ENotAdmin)]
fun proposed_admin_cannot_upgrade_before_accepting() {
    let mut scenario = world::begin();
    scenario.next_tx(council());
    let mut config = scenario.take_shared<Config>();
    config.propose_admin(NEW_COUNCIL, scenario.ctx());
    ts::return_shared(config);
    upgrade_as(&mut scenario, NEW_COUNCIL);
    abort
}

#[test]
fun upgrading_skips_the_version_guard_on_purpose() {
    // An older package version can still authorize, so a broken later
    // version can never lock the council out of fixing it.
    let mut scenario = world::begin();
    world::lock_out_this_version(&mut scenario);
    upgrade_as(&mut scenario, council());
    scenario.end();
}

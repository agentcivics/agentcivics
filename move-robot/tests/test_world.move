/// Shared set-up for the unit tests: one council, a maker with a model and
/// one unit of it, two operators, a certifier, an outsider and a robot key.
///
/// Move unit tests let any sender pass any shared object, so they check the
/// rules written in the functions, not who can reach a call on a real
/// network. `scripts/test-roles-localnet.mjs` checks that part.
#[test_only]
module robot_registry::test_world;

use robot_registry::config::{Self, Config};
use robot_registry::party::{Self, Party, Directory};
use robot_registry::registration;
use robot_registry::unit::{Self, Unit, Model};
use robot_registry::unit_records::UnitRecords;
use std::string::String;
use sui::coin::{Self, Coin};
use sui::sui::SUI;
use sui::test_scenario::{Self as ts, Scenario};

const COUNCIL: address = @0xC0;
const MAKER: address = @0xA1;
const OPERATOR_A: address = @0xB1;
const OPERATOR_B: address = @0xB2;
const CERTIFIER: address = @0xCE;
const CERTIFIER_NEW_KEY: address = @0xCF;
const OUTSIDER: address = @0xBAD;
const ROBOT: address = @0x707;

public fun council(): address { COUNCIL }
public fun maker_key(): address { MAKER }
public fun operator_a_key(): address { OPERATOR_A }
public fun operator_b_key(): address { OPERATOR_B }
public fun certifier_key(): address { CERTIFIER }
public fun certifier_new_key(): address { CERTIFIER_NEW_KEY }
public fun outsider_key(): address { OUTSIDER }
public fun robot_key(): address { ROBOT }

public struct World has copy, drop {
    maker: ID,
    operator_a: ID,
    operator_b: ID,
    certifier: ID,
    outsider: ID,
    model: ID,
    unit: ID,
    records: ID,
}

public fun maker(world: &World): ID { world.maker }
public fun operator_a(world: &World): ID { world.operator_a }
public fun operator_b(world: &World): ID { world.operator_b }
public fun certifier(world: &World): ID { world.certifier }
public fun outsider(world: &World): ID { world.outsider }
public fun model(world: &World): ID { world.model }
public fun unit(world: &World): ID { world.unit }
public fun records(world: &World): ID { world.records }

/// A 32-byte hash made of one repeated byte.
public fun hash(byte: u8): vector<u8> {
    let mut result = vector[];
    32u64.do!(|_| result.push_back(byte));
    result
}

public fun text(bytes: vector<u8>): String { bytes.to_string() }

/// A string of `length` bytes.
public fun long_text(length: u64): String {
    let mut bytes = vector[];
    length.do!(|_| bytes.push_back(65u8));
    bytes.to_string()
}

/// Publishes the package as the council and returns a running scenario.
/// Each later transaction advances the network clock by 1 ms.
public fun begin(): Scenario {
    let mut scenario = ts::begin(COUNCIL);
    config::init_for_testing(scenario.ctx());
    party::init_for_testing(scenario.ctx());
    scenario
}

/// Starts the next transaction with the clock at `timestamp_ms`. The sender
/// stays the previous one; helpers that act start their own transaction.
public fun next_tx_at(scenario: &mut Scenario, timestamp_ms: u64) {
    let builder = ts::ctx_builder(scenario).set_clock_timestamp(timestamp_ms);
    scenario.next_with_context(builder);
}

public fun create_party(scenario: &mut Scenario, sender: address, name: vector<u8>): ID {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let mut directory = scenario.take_shared<Directory>();
    let party_id = party::create_party(&config, &mut directory, name.to_string(), b"example.org".to_string(), scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(directory);
    party_id
}

public fun register_model(scenario: &mut Scenario, sender: address, maker: ID): ID {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let mut maker_party = scenario.take_shared_by_id<Party>(maker);
    let model_id = unit::register_model(
        &config,
        &mut maker_party,
        b"Courier X1".to_string(),
        b"CX1".to_string(),
        b"https://example.org/cx1.pdf".to_string(),
        hash(9),
        scenario.ctx(),
    );
    ts::return_shared(config);
    ts::return_shared(maker_party);
    model_id
}

public fun publish_release(scenario: &mut Scenario, sender: address, maker: ID, model: ID, firmware_hash: vector<u8>) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let maker_party = scenario.take_shared_by_id<Party>(maker);
    let mut model_object = scenario.take_shared_by_id<Model>(model);
    unit::publish_firmware_release(
        &config,
        &maker_party,
        &mut model_object,
        firmware_hash,
        b"1.0.0".to_string(),
        b"".to_string(),
        scenario.ctx(),
    );
    ts::return_shared(config);
    ts::return_shared(maker_party);
    ts::return_shared(model_object);
}

/// Registers a unit of `model` and returns (unit, records).
public fun register_unit_of_model(
    scenario: &mut Scenario,
    sender: address,
    maker: ID,
    model: ID,
    serial_number: vector<u8>,
): (ID, ID) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let mut maker_party = scenario.take_shared_by_id<Party>(maker);
    let mut model_object = scenario.take_shared_by_id<Model>(model);
    let unit_id = registration::register_unit_of_model(
        &config,
        &mut maker_party,
        &mut model_object,
        serial_number.to_string(),
        hash(1),
        b"1.0.0".to_string(),
        b"".to_string(),
        vector[],
        scenario.ctx(),
    );
    ts::return_shared(config);
    ts::return_shared(maker_party);
    ts::return_shared(model_object);
    scenario.next_tx(sender);
    let unit_object = scenario.take_shared_by_id<Unit>(unit_id);
    let records_id = unit_object.records();
    ts::return_shared(unit_object);
    (unit_id, records_id)
}

/// Registers a unit without a model and returns (unit, records).
public fun register_plain_unit(scenario: &mut Scenario, sender: address, maker: ID, serial_number: vector<u8>): (ID, ID) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let mut maker_party = scenario.take_shared_by_id<Party>(maker);
    let unit_id = registration::register_unit(
        &config,
        &mut maker_party,
        serial_number.to_string(),
        hash(1),
        b"1.0.0".to_string(),
        b"".to_string(),
        vector[],
        scenario.ctx(),
    );
    ts::return_shared(config);
    ts::return_shared(maker_party);
    scenario.next_tx(sender);
    let unit_object = scenario.take_shared_by_id<Unit>(unit_id);
    let records_id = unit_object.records();
    ts::return_shared(unit_object);
    (unit_id, records_id)
}

/// Parties for every role, a model with one released firmware (hash(1)),
/// and unit SN-0001 of that model, held by the maker (no operator yet).
public fun setup(scenario: &mut Scenario): World {
    let maker = create_party(scenario, MAKER, b"Acme Robotics");
    let operator_a = create_party(scenario, OPERATOR_A, b"Fleet Operator A");
    let operator_b = create_party(scenario, OPERATOR_B, b"Fleet Operator B");
    let certifier = create_party(scenario, CERTIFIER, b"Test Lab One");
    let outsider = create_party(scenario, OUTSIDER, b"Outsider Inc");
    let model = register_model(scenario, MAKER, maker);
    publish_release(scenario, MAKER, maker, model, hash(1));
    let (unit, records) = register_unit_of_model(scenario, MAKER, maker, model, b"SN-0001");
    World { maker, operator_a, operator_b, certifier, outsider, model, unit, records }
}

/// Custodian (signed by `sender` with party `custodian`) names `nominee`.
public fun nominate(scenario: &mut Scenario, sender: address, custodian: ID, unit: ID, nominee: ID) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let custodian_party = scenario.take_shared_by_id<Party>(custodian);
    let nominee_party = scenario.take_shared_by_id<Party>(nominee);
    let mut unit_object = scenario.take_shared_by_id<Unit>(unit);
    unit::nominate_operator(&config, &custodian_party, &mut unit_object, &nominee_party, scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(custodian_party);
    ts::return_shared(nominee_party);
    ts::return_shared(unit_object);
}

public fun accept(scenario: &mut Scenario, sender: address, operator: ID, unit: ID) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let operator_party = scenario.take_shared_by_id<Party>(operator);
    let mut unit_object = scenario.take_shared_by_id<Unit>(unit);
    unit::accept_operator(&config, &operator_party, &mut unit_object, scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(operator_party);
    ts::return_shared(unit_object);
}

/// Maker names operator A and A accepts.
public fun sell_to_operator_a(scenario: &mut Scenario, world: &World) {
    nominate(scenario, MAKER, world.maker, world.unit, world.operator_a);
    accept(scenario, OPERATOR_A, world.operator_a, world.unit);
}

public fun set_robot_key(scenario: &mut Scenario, sender: address, custodian: ID, unit: ID, key: address) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let custodian_party = scenario.take_shared_by_id<Party>(custodian);
    let mut unit_object = scenario.take_shared_by_id<Unit>(unit);
    unit::set_robot_key(&config, &custodian_party, &mut unit_object, key, b"".to_string(), vector[], scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(custodian_party);
    ts::return_shared(unit_object);
}

public fun decommission(scenario: &mut Scenario, sender: address, custodian: ID, unit: ID) {
    scenario.next_tx(sender);
    let config = scenario.take_shared<Config>();
    let custodian_party = scenario.take_shared_by_id<Party>(custodian);
    let mut unit_object = scenario.take_shared_by_id<Unit>(unit);
    unit::decommission(&config, &custodian_party, &mut unit_object, b"End of life".to_string(), scenario.ctx());
    ts::return_shared(config);
    ts::return_shared(custodian_party);
    ts::return_shared(unit_object);
}

/// Moves the shared config to a version no package has, so every write
/// aborts with the wrong-version code, as calls through an older package do
/// after `migrate`.
public fun lock_out_this_version(scenario: &mut Scenario) {
    scenario.next_tx(COUNCIL);
    let mut config = scenario.take_shared<Config>();
    config::set_version_for_testing(&mut config, config::package_version() + 1);
    ts::return_shared(config);
}

/// A coin of `value` MIST for paying fees.
public fun coin_of(scenario: &mut Scenario, value: u64): Coin<SUI> {
    coin::mint_for_testing<SUI>(value, scenario.ctx())
}

public fun take_records(scenario: &Scenario, records: ID): UnitRecords {
    scenario.take_shared_by_id<UnitRecords>(records)
}

/// Registering a unit creates two shared objects: the unit's record
/// (`unit::Unit`) and its record list (`unit_records::UnitRecords`), each
/// naming the other. This module exists only to create them together: the
/// record list module reads units, so the unit module cannot also create
/// record lists without a dependency cycle, which Move forbids.
module robot_registry::registration;

use robot_registry::config::{Self, Config};
use robot_registry::party::{Self, Party};
use robot_registry::unit::{Self, Model};
use robot_registry::unit_records;
use std::string::String;

/// The maker registers a unit that belongs to no model. The serial number
/// must be new for this maker. Returns the unit's ID.
public fun register_unit(
    config: &Config,
    maker: &mut Party,
    serial_number: String,
    shipped_firmware_hash: vector<u8>,
    shipped_firmware_version: String,
    details_uri: String,
    details_hash: vector<u8>,
    ctx: &mut TxContext,
): ID {
    let records = unit_records::new(ctx);
    let new_unit = unit::new(
        config,
        maker,
        option::none(),
        false,
        serial_number,
        shipped_firmware_hash,
        shipped_firmware_version,
        details_uri,
        details_hash,
        object::id(&records),
        ctx,
    );
    let unit_id = object::id(&new_unit);
    unit_records::bind_and_share(records, unit_id);
    unit::share(new_unit);
    unit_id
}

/// The maker registers a unit of one of its own models. Only the model's
/// maker can. The shipped firmware entry says whether its hash is one of the
/// model's published releases. Returns the unit's ID.
public fun register_unit_of_model(
    config: &Config,
    maker: &mut Party,
    model: &mut Model,
    serial_number: String,
    shipped_firmware_hash: vector<u8>,
    shipped_firmware_version: String,
    details_uri: String,
    details_hash: vector<u8>,
    ctx: &mut TxContext,
): ID {
    config::assert_current_version(config);
    party::assert_controller(maker, ctx);
    unit::assert_maker_of_model(model, maker);
    let matches_release = model.model_has_release(shipped_firmware_hash);
    let records = unit_records::new(ctx);
    let new_unit = unit::new(
        config,
        maker,
        option::some(object::id(model)),
        matches_release,
        serial_number,
        shipped_firmware_hash,
        shipped_firmware_version,
        details_uri,
        details_hash,
        object::id(&records),
        ctx,
    );
    let unit_id = object::id(&new_unit);
    unit::add_unit_to_model(model, unit_id);
    unit_records::bind_and_share(records, unit_id);
    unit::share(new_unit);
    unit_id
}

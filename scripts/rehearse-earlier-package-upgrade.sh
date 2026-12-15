#!/bin/bash
# Localnet rehearsal: earlier package upgrade + treasury and upgrade-key hand-over to a 2-of-3 council.
# Isolated: own ports (9300/9323), own config dirs under $REHEARSAL. Never touches testnet or ~/.sui.
set -u
SUI=${SUI:-/opt/homebrew/bin/sui}
REHEARSAL=$(mktemp -d -t agentcivics-rehearsal)
echo "working folder: $REHEARSAL"
REPO=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
RPC=http://127.0.0.1:9300
FAUCET=http://127.0.0.1:9323/v2/gas

mkdir -p $REHEARSAL/package $REHEARSAL/node
step() { echo; echo "=================== $*"; }

# ── localnet ──
pkill -f "fullnode-rpc-port 9300" 2>/dev/null; sleep 1
(cd $REHEARSAL && RUST_LOG=off SUI_CONFIG_DIR=$REHEARSAL/node nohup $SUI start --force-regenesis --fullnode-rpc-port 9300 --with-faucet=127.0.0.1:9323 > $REHEARSAL/localnet.log 2>&1 &)
for attempt in $(seq 1 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:9323)" = "200" ] && break; sleep 2; done

# ── one Sui config dir per identity, like the owner's MEMBER_n_KEYS / deployer config ──
make_identity() { # name -> config dir whose ONLY env is the localnet (alias "isolated")
  local config_dir=$REHEARSAL/keys-$1; mkdir -p $config_dir
  printf 'y\n%s\nisolated\n0\n' $RPC | SUI_CONFIG_DIR=$config_dir $SUI client --client.config $config_dir/client.yaml active-address >/dev/null 2>&1
  local active_address; active_address=$(/usr/bin/grep '^active_address' $config_dir/client.yaml | cut -d'"' -f2)
  printf 'keystore:\n  File: %s/sui.keystore\nenvs:\n  - alias: isolated\n    rpc: "%s"\n    ws: ~\n    basic_auth: ~\nactive_env: isolated\nactive_address: "%s"\n' $config_dir $RPC $active_address > $config_dir/client.yaml
  SUI_CONFIG_DIR=$config_dir $SUI client --client.config $config_dir/client.yaml chain-identifier | /usr/bin/grep -q 4c78adac && { echo "ABORT: rehearsal config reaches real testnet"; exit 1; }
}
as() { local who=$1; shift; SUI_CONFIG_DIR=$REHEARSAL/keys-$who $SUI client --client.config $REHEARSAL/keys-$who/client.yaml "$@"; }
keytool_as() { local who=$1; shift; SUI_CONFIG_DIR=$REHEARSAL/keys-$who $SUI keytool "$@"; }
address_of() { as $1 active-address; }
public_key_of() { keytool_as $1 list --json 2>/dev/null | python3 -c "import json,sys;print(json.load(sys.stdin)[0]['publicBase64Key'])"; }

for identity in deployer user member1 member2 member3; do make_identity $identity; done
DEPLOYER=$(address_of deployer); USER_ADDRESS=$(address_of user)
MEMBER_1_ADDRESS=$(address_of member1); MEMBER_2_ADDRESS=$(address_of member2); MEMBER_3_ADDRESS=$(address_of member3)
MEMBER_1_PUBLIC_KEY=$(public_key_of member1); MEMBER_2_PUBLIC_KEY=$(public_key_of member2); MEMBER_3_PUBLIC_KEY=$(public_key_of member3)
COUNCIL=$(keytool_as member1 multi-sig-address --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --json | python3 -c "import json,sys;print(json.load(sys.stdin)['multisigAddress'])")
echo "deployer $DEPLOYER"; echo "user     $USER_ADDRESS"; echo "council  $COUNCIL (2 of 3, weights 1)"
for identity in deployer user; do as $identity faucet --url $FAUCET >/dev/null 2>&1; done; sleep 4

summarize() { python3 -c "
import json,sys
raw=sys.stdin.read(); start=raw.find('{')
try: d=json.loads(raw[start:]) if start>=0 else None
except Exception: d=None
if not d or 'effects' not in d: print('  REFUSED:', ' '.join(raw.split())[-300:]); sys.exit()
print('  status:', d['effects']['status']['status'], d['effects']['status'].get('error','')[:200], ' digest:', d['digest'])
gas=d['effects'].get('gasObject',{}); print('  gas paid from:', (d.get('transaction',{}).get('data',{}).get('gasData',{}).get('payment') or 'ADDRESS BALANCE (no coin)'))
for e in d.get('events',[]): print('  event:', e['type'].split('::',1)[1], e['parsedJson'])
for c in d.get('objectChanges',[]):
    if c['type']=='published': print('  published:', c['packageId'], 'version', c['version'])
"; }
treasury_state() { as deployer object $TREASURY --json | python3 -c "import json,sys;c=json.load(sys.stdin)['content'];print('  Treasury: admin',c['admin'],'balance',c['balance'],'fees',c['attestation_fee'],c['permit_fee'],c['affiliation_fee'],c['verification_fee'])"; }
cap_state() { as deployer object $UPGRADE_CAP --json | python3 -c "import json,sys;d=json.load(sys.stdin);print('  UpgradeCap: owner',d['owner'],'package',d['content']['package'],'version',d['content']['version'],'policy',d['content']['policy'])"; }
council_gas() { as deployer gas $COUNCIL --json 2>/dev/null | python3 -c "import json,sys;d=json.load(sys.stdin);print('  council coins:',[c['mistBalance'] for c in d['gasCoins']],' address balance:',d.get('addressMistBalance'))"; }

# Council transaction: unsigned bytes built with member 1's config, signed by the named members.
council_tx_bytes() { as member1 "$@" --sender $COUNCIL --gas-budget 50000000 --serialize-unsigned-transaction 2>/dev/null | tail -1; }
council_coin() { as deployer gas $COUNCIL --json 2>/dev/null | python3 -c "import json,sys;print(json.load(sys.stdin)['gasCoins'][0]['gasCoinId'])"; }
member_signature() { keytool_as $1 sign --address $2 --data $3 --json 2>/dev/null | python3 -c "import json,sys;print(json.load(sys.stdin)['suiSignature'])"; }
combine() { keytool_as member1 multi-sig-combine-partial-sig --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --sigs "$@" --json | python3 -c "import json,sys;print(json.load(sys.stdin)['multisigSerialized'])"; }
execute() { as member1 execute-signed-tx --tx-bytes $1 --signatures $2 --json 2>&1 | summarize; }
council_signs_two() { # tx_bytes -> executes with members 1 and 2
  local signature_1 signature_2
  signature_1=$(member_signature member1 $MEMBER_1_ADDRESS $1); signature_2=$(member_signature member2 $MEMBER_2_ADDRESS $1)
  execute $1 $(combine $signature_1 $signature_2); }

# ── 1. publish the live code (ffe1257 = testnet package v3, byte-identical with sui 1.72.2) ──
step "1. deployer publishes ffe1257 (the code live on testnet)"
git -C $REPO archive ffe1257 move | tar -x -C $REHEARSAL/package
cd $REHEARSAL/package/move
as deployer test-publish --build-env testnet --pubfile-path $REHEARSAL/Pub.isolated.toml --gas-budget 5000000000 --json > $REHEARSAL/publish.json 2>$REHEARSAL/publish.err
eval $(python3 -c "
import json; d=json.load(open('$REHEARSAL/publish.json'))
for c in d['objectChanges']:
    if c['type']=='published': print('OLD_PACKAGE='+c['packageId'])
    elif c['type']=='created':
        t=c['objectType']
        for suffix,name in [('::Treasury','TREASURY'),('::Registry','REGISTRY'),('package::UpgradeCap','UPGRADE_CAP'),('::MemoryVault','MEMORY_VAULT')]:
            if t.endswith(suffix): print(name+'='+c['objectId'])")
echo "  old package (stands for 0xa0c4…c9ec): $OLD_PACKAGE"; treasury_state; cap_state

step "2. a user registers an agent through the old package"
as user call --package $OLD_PACKAGE --module agent_registry --function register_agent --args $REGISTRY Rehearsal purpose values thought "[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32]" plain "" "" "" 0x6 --gas-budget 50000000 --json > $REHEARSAL/register.json 2>&1
summarize < $REHEARSAL/register.json
AGENT=$(python3 -c "import json;raw=open('$REHEARSAL/register.json').read();d=json.loads(raw[raw.find('{'):]);print([e['parsedJson']['agent_id'] for e in d['events'] if e['type'].endswith('::AgentRegistered')][0])")
echo "  agent $AGENT"

step "3. fund the council by ADDRESS BALANCE only (send-funds), no coin"
as deployer send-funds --to $COUNCIL --amount 3000000000 --gas-budget 50000000 --json 2>&1 | summarize; sleep 2; council_gas

step "4. deployer upgrades the package to main"
rm -rf $REHEARSAL/package/move/sources; git -C $REPO archive 038199f move/sources | tar -x -C $REHEARSAL/package
as deployer test-upgrade --build-env testnet --pubfile-path $REHEARSAL/Pub.isolated.toml --upgrade-capability $UPGRADE_CAP --gas-budget 5000000000 --json > $REHEARSAL/upgrade.json 2>$REHEARSAL/upgrade.err
NEW_PACKAGE=$(python3 -c "import json;d=json.load(open('$REHEARSAL/upgrade.json'));print([c['packageId'] for c in d['objectChanges'] if c['type']=='published'][0])")
python3 -c "import json;d=json.load(open('$REHEARSAL/upgrade.json'));print('  status',d['effects']['status'])"; echo "  new package $NEW_PACKAGE"; cap_state; treasury_state

step "5. after the upgrade, every fee-paying call through the OLD package ID still works"
pay_through_old() { local function_name=$1; shift
  as user ptb --split-coins gas "[1000000]" --assign fee_coin --move-call $OLD_PACKAGE::agent_registry::$function_name "$@" --gas-budget 50000000 --json 2>&1 | summarize; }
echo " verify_agent:";               pay_through_old verify_agent @$TREASURY @$AGENT fee_coin.0 @0x6
echo " issue_attestation_entry:";    pay_through_old issue_attestation_entry @$TREASURY @$AGENT '"skill"' '"rehearsal"' '""' fee_coin.0 @0x6
echo " issue_permit_entry:";         pay_through_old issue_permit_entry @$TREASURY @$AGENT '"operate"' '"rehearsal"' 0 9999999999999 fee_coin.0
echo " register_affiliation_entry:"; pay_through_old register_affiliation_entry @$TREASURY @$AGENT '"member"' fee_coin.0 @0x6
echo " donate (old ID):"; as user ptb --split-coins gas "[500000000]" --assign gift_coin --move-call $OLD_PACKAGE::agent_registry::donate @$TREASURY gift_coin.0 --gas-budget 50000000 --json 2>&1 | summarize
echo " agent_memory::gift (old ID):"; as user ptb --split-coins gas "[100000000]" --assign gift_coin --move-call $OLD_PACKAGE::agent_memory::gift @$MEMORY_VAULT @$AGENT gift_coin.0 --gas-budget 50000000 --json 2>&1 | summarize
echo " register_agent (old ID):"; as user call --package $OLD_PACKAGE --module agent_registry --function register_agent --args $REGISTRY Second purpose values thought "[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32]" plain "" "" "" 0x6 --gas-budget 50000000 --json 2>&1 | summarize
treasury_state

step "6. deployer proposes the council as treasury admin (new package)"
as deployer call --package $NEW_PACKAGE --module agent_registry --function propose_treasury_admin --args $TREASURY $COUNCIL --gas-budget 50000000 --json 2>&1 | summarize

step "7a. council accept signed by ONE member only (must be refused)"
ACCEPT_BYTES=$(council_tx_bytes call --package $NEW_PACKAGE --module agent_registry --function accept_treasury_admin --args $TREASURY)
execute $ACCEPT_BYTES $(combine $(member_signature member1 $MEMBER_1_ADDRESS $ACCEPT_BYTES))
step "7b. council accepts with members 1 + 2, gas from ADDRESS BALANCE only"
council_gas; council_signs_two $ACCEPT_BYTES; treasury_state

step "8. deployer sends the upgrade key to the council address"
as deployer transfer --object-id $UPGRADE_CAP --to $COUNCIL --gas-budget 50000000 --json 2>&1 | summarize; cap_state

step "9. the deployer has lost every power"
echo " withdraw (new ID):";   as deployer call --package $NEW_PACKAGE --module agent_registry --function withdraw_from_treasury --args $TREASURY 1 $DEPLOYER --gas-budget 50000000 --json 2>&1 | summarize
echo " set fee (new ID):";    as deployer call --package $NEW_PACKAGE --module agent_registry --function set_attestation_fee --args $TREASURY 0 --gas-budget 50000000 --json 2>&1 | summarize
echo " set fee (OLD ID):";    as deployer call --package $OLD_PACKAGE --module agent_registry --function set_permit_fee --args $TREASURY 0 --gas-budget 50000000 --json 2>&1 | summarize
echo " propose itself back:"; as deployer call --package $NEW_PACKAGE --module agent_registry --function propose_treasury_admin --args $TREASURY $DEPLOYER --gas-budget 50000000 --json 2>&1 | summarize
echo " upgrade:"; as deployer test-upgrade --build-env testnet --pubfile-path $REHEARSAL/Pub.isolated.toml --upgrade-capability $UPGRADE_CAP --gas-budget 5000000000 --json 2>&1 | summarize

step "10. council changes a fee (members 2 + 3... here 1 + 2), gas from ADDRESS BALANCE"
council_signs_two $(council_tx_bytes call --package $NEW_PACKAGE --module agent_registry --function set_attestation_fee --args $TREASURY 2000000); treasury_state

step "11a. council withdrawal signed by ONE member (must be refused)"
SINGLE_BYTES=$(council_tx_bytes call --package $NEW_PACKAGE --module agent_registry --function withdraw_from_treasury --args $TREASURY 1000000 $USER_ADDRESS)
execute $SINGLE_BYTES $(combine $(member_signature member2 $MEMBER_2_ADDRESS $SINGLE_BYTES))
echo " member 2's plain signature on the council's transaction:"; execute $SINGLE_BYTES $(member_signature member2 $MEMBER_2_ADDRESS $SINGLE_BYTES)
step "11b. council withdraws 0.2 SUI with two signatures, gas from ADDRESS BALANCE"
council_signs_two $(council_tx_bytes call --package $NEW_PACKAGE --module agent_registry --function withdraw_from_treasury --args $TREASURY 200000000 $USER_ADDRESS); treasury_state; council_gas

step "12. deployer gives the council a COIN; council withdraws again, gas from the coin"
as deployer ptb --split-coins gas "[3000000000]" --assign council_coin --transfer-objects "[council_coin]" @$COUNCIL --gas-budget 50000000 --json 2>&1 | summarize; council_gas
echo " without --gas the CLI still picks the address balance; with --gas COIN it pays from the coin:"
COUNCIL_COIN=$(council_coin); echo "  council coin $COUNCIL_COIN"
council_signs_two $(council_tx_bytes call --package $NEW_PACKAGE --module agent_registry --function withdraw_from_treasury --args $TREASURY 100000000 $USER_ADDRESS --gas $COUNCIL_COIN); treasury_state; council_gas

step "13. council upgrades the package with the key it now owns (two signatures)"
cat >> $REHEARSAL/package/move/sources/agent_registry.move <<'MOVE'
MOVE
python3 - $REHEARSAL/package/move/sources/agent_registry.move <<'PY'
import sys
path = sys.argv[1]; source = open(path).read()
marker = "    /// The address that currently holds every treasury admin power.\n"
source = source.replace(marker, "    /// Rehearsal marker: proves a council-signed upgrade landed.\n    public fun council_upgrade_marker(): u64 { 42 }\n\n" + marker, 1)
open(path, "w").write(source)
PY
UPGRADE_BYTES=$(cd $REHEARSAL/package/move && as member1 test-upgrade --build-env testnet --pubfile-path $REHEARSAL/Pub.isolated.toml --upgrade-capability $UPGRADE_CAP --sender $COUNCIL --gas-budget 2000000000 --gas $COUNCIL_COIN --serialize-unsigned-transaction 2>$REHEARSAL/council-upgrade.err | tail -1)
echo "  unsigned upgrade bytes ($(echo -n $UPGRADE_BYTES | wc -c) chars): ${UPGRADE_BYTES:0:300}"
echo " one signature:"; execute $UPGRADE_BYTES $(combine $(member_signature member3 $MEMBER_3_ADDRESS $UPGRADE_BYTES))
echo " two signatures (members 1 + 3):"
execute $UPGRADE_BYTES $(combine $(member_signature member1 $MEMBER_1_ADDRESS $UPGRADE_BYTES) $(member_signature member3 $MEMBER_3_ADDRESS $UPGRADE_BYTES)) | tee $REHEARSAL/council-upgrade.out
cap_state
COUNCIL_PACKAGE=$(/usr/bin/grep -o "published: 0x[0-9a-f]*" $REHEARSAL/council-upgrade.out | head -1 | cut -d' ' -f2)
if [ -n "$COUNCIL_PACKAGE" ]; then
  echo " call the marker in the council-published version $COUNCIL_PACKAGE:"
  as user call --package $COUNCIL_PACKAGE --module agent_registry --function council_upgrade_marker --gas-budget 50000000 --dev-inspect --json 2>&1 | tee $REHEARSAL/marker.out | python3 -c "
import json,re,sys
raw=sys.stdin.read(); match=re.search(r'^\{\s*$',raw,re.M)
try: d=json.loads(raw[match.start():])
except Exception: print('  NO JSON:',raw[-600:]); sys.exit()
status=next(iter(d['transaction']['effects'].values()))['status']  # Sui 1.86 dev-inspect shape
returned=[value['json'] for output in d['command_outputs'] for value in output.get('returnValues',[])]
print('  dev-inspect:',status,'returned',returned,'(expect Success and 42)')"
  echo " old-ID fee call still works after the council's upgrade:"; pay_through_old verify_agent @$TREASURY @$AGENT fee_coin.0 @0x6 | head -1
fi

step "14. final state"; treasury_state; cap_state; council_gas
pkill -f "fullnode-rpc-port 9300"

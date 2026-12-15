#!/bin/bash
# Runs the owner runbook's zsh blocks LITERALLY (pasted into an interactive zsh) against an isolated localnet.
# Substitutions only: testnet IDs -> localnet IDs, the council address/keys -> throwaway council,
# `sui client upgrade` -> `sui client test-upgrade --build-env testnet --pubfile-path` (localnet cannot use the testnet chain-id entry),
# PASTE lines -> computed values. Never touches testnet or ~/.sui.
set -u
SUI=${SUI:-/opt/homebrew/bin/sui}
HARNESS=$(mktemp -d -t agentcivics-rehearsal)
echo "working folder: $HARNESS"
REPO=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
RUNBOOK=$REPO/docs/runbooks/earlier-package-council-handover.md
RPC=http://127.0.0.1:9300
FAUCET=http://127.0.0.1:9323/v2/gas
FAKE_HOME=$HARNESS/home
WORK=$FAKE_HOME/tmp/agentcivics

pkill -f "fullnode-rpc-port 9300" 2>/dev/null; sleep 1
mkdir -p $HARNESS/node $HARNESS/publish $WORK/council
(cd $HARNESS && RUST_LOG=off SUI_CONFIG_DIR=$HARNESS/node nohup $SUI start --force-regenesis --fullnode-rpc-port 9300 --with-faucet=127.0.0.1:9323 > $HARNESS/localnet.log 2>&1 &)
for attempt in $(seq 1 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:9323)" = "200" ] && break; sleep 2; done

make_identity() { # name -> config dir with env alias "testnet" pointing at the localnet
  local config_dir=$HARNESS/keys-$1; mkdir -p $config_dir
  printf 'y\n%s\ntestnet\n0\n' $RPC | SUI_CONFIG_DIR=$config_dir $SUI client --client.config $config_dir/client.yaml active-address >/dev/null 2>&1
  # Rewrite client.yaml so its ONLY env is the localnet, under the alias "testnet". No real testnet env exists in it.
  local active_address; active_address=$(/usr/bin/grep '^active_address' $config_dir/client.yaml | cut -d'"' -f2)
  printf 'keystore:\n  File: %s/sui.keystore\nenvs:\n  - alias: testnet\n    rpc: "%s"\n    ws: ~\n    basic_auth: ~\nactive_env: testnet\nactive_address: "%s"\n' $config_dir $RPC $active_address > $config_dir/client.yaml
  SUI_CONFIG_DIR=$config_dir $SUI client --client.config $config_dir/client.yaml chain-identifier | /usr/bin/grep -q 4c78adac && { echo "ABORT: harness config reaches real testnet"; exit 1; }
}
as() { local who=$1; shift; SUI_CONFIG_DIR=$HARNESS/keys-$who $SUI client --client.config $HARNESS/keys-$who/client.yaml "$@"; }
for identity in deployer user member1 member2 member3; do make_identity $identity; done
address_of() { as $1 active-address; }
public_key_of() { SUI_CONFIG_DIR=$HARNESS/keys-$1 $SUI keytool list --json 2>/dev/null | python3 -c "import json,sys;print(json.load(sys.stdin)[0]['publicBase64Key'])"; }
DEPLOYER=$(address_of deployer); USER_ADDRESS=$(address_of user)
for member_number in 1 2 3; do
  eval MEMBER_${member_number}_ADDRESS=$(address_of member$member_number)
  eval MEMBER_${member_number}_PUBLIC_KEY=$(public_key_of member$member_number)
done
COUNCIL=$(SUI_CONFIG_DIR=$HARNESS/keys-member1 $SUI keytool multi-sig-address --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --json | python3 -c "import json,sys;print(json.load(sys.stdin)['multisigAddress'])")
LOCAL_CHAIN_ID=$(as deployer chain-identifier | tail -1 | awk '{print $2}')
[ "$LOCAL_CHAIN_ID" = 4c78adac -o -z "$LOCAL_CHAIN_ID" ] && { echo "ABORT: not a localnet"; exit 1; }
echo "deployer $DEPLOYER council $COUNCIL chain $LOCAL_CHAIN_ID"
for identity in deployer user; do as $identity faucet --url $FAUCET >/dev/null 2>&1; done; sleep 3
as deployer faucet --url $FAUCET >/dev/null 2>&1; sleep 3

# The "live" package: ffe1257 published by the deployer (stands for 0xa0c4…).
git clone -q $REPO $WORK/checkout && git -C $WORK/checkout checkout -q 038199f
git -C $WORK/checkout checkout -q ffe1257 -- move/sources
PUBFILE=$HARNESS/Pub.localnet.toml
(cd $WORK/checkout/move && as deployer test-publish --build-env testnet --pubfile-path $PUBFILE --gas-budget 5000000000 --json > $HARNESS/publish.json 2>$HARNESS/publish.err)
eval $(python3 -c "
import json; d=json.load(open('$HARNESS/publish.json'))
for c in d['objectChanges']:
    if c['type']=='published': print('OLD_PACKAGE='+c['packageId'])
    elif c['type']=='created':
        t=c['objectType']
        for suffix,name in [('::Treasury','TREASURY'),('package::UpgradeCap','UPGRADE_CAP')]:
            if t.endswith(suffix): print(name+'='+c['objectId'])")
echo "old package $OLD_PACKAGE treasury $TREASURY cap $UPGRADE_CAP"
# Council gas by address balance only; some treasury balance for the later withdraw.
as deployer send-funds --to $COUNCIL --amount 3000000000 --gas-budget 50000000 >/dev/null 2>&1
as user ptb --split-coins gas "[500000000]" --assign gift_coin --move-call $OLD_PACKAGE::agent_registry::donate @$TREASURY gift_coin.0 --gas-budget 50000000 >/dev/null 2>&1
sleep 2

# The owner's working folder: checkout at the proven commit, council file of the throwaway council, .mise.toml.
git -C $WORK/checkout checkout -q 038199f -- move/sources
git -C $WORK/checkout status --short
python3 - $WORK/checkout/move-robot/council.testnet.json "$COUNCIL" "$MEMBER_1_PUBLIC_KEY" "$MEMBER_2_PUBLIC_KEY" "$MEMBER_3_PUBLIC_KEY" "$MEMBER_1_ADDRESS" "$MEMBER_2_ADDRESS" "$MEMBER_3_ADDRESS" <<'PY'
import json,sys
path,address,k1,k2,k3,a1,a2,a3=sys.argv[1:]
council=json.load(open(path)); council['address']=address
for member,key,addr in zip(council['members'],[k1,k2,k3],[a1,a2,a3]): member['publicKey']=key; member['address']=addr
open(path,'w').write(json.dumps(council,indent=2)+'\n')
PY
cp $WORK/checkout/move-robot/council.testnet.json $WORK/council/council.testnet.json
cat > $WORK/.mise.toml <<TOML
[env]
COUNCIL_DIR = "$WORK/council"
MEMBER_1_KEYS = "$HARNESS/keys-member1"
MEMBER_2_KEYS = "$HARNESS/keys-member2"
MEMBER_3_KEYS = "$HARNESS/keys-member3"
MEMBER_1_ADDRESS = "$MEMBER_1_ADDRESS"
MEMBER_2_ADDRESS = "$MEMBER_2_ADDRESS"
MEMBER_3_ADDRESS = "$MEMBER_3_ADDRESS"
MEMBER_1_PUBLIC_KEY = "$MEMBER_1_PUBLIC_KEY"
MEMBER_2_PUBLIC_KEY = "$MEMBER_2_PUBLIC_KEY"
MEMBER_3_PUBLIC_KEY = "$MEMBER_3_PUBLIC_KEY"
SUI_CONFIG_DIR = "$HARNESS/keys-member1"
TOML

# Extract the zsh blocks in page order and substitute.
python3 - $RUNBOOK $HARNESS/owner-session.zsh <<PY
import re,sys
runbook,out=sys.argv[1:]
text=open(runbook).read()
blocks=re.findall(r'\`\`\`zsh\n(.*?)\`\`\`', text, re.S)
real_council='0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a'
subs=[
 ('DEPLOYER=0x358b0ce1d7bc4f6a83f9c1e4a6ed7d63b0207a623ad9e9531e0a70b87f6cfeab','DEPLOYER=$DEPLOYER'),
 ('TREASURY=0xa99388ee8f71cc799720e916b15ea0a3514b6a44f352ce0283d7b694f844c7e5','TREASURY=$TREASURY'),
 ('UPGRADE_CAP=0xbbe9d7f59c962068b764f97d2e99e4bfd8bfe85a8db77bc98fa53ab8a7d8c7b5','UPGRADE_CAP=$UPGRADE_CAP'),
 ('CURRENT_PACKAGE=0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec','CURRENT_PACKAGE=$OLD_PACKAGE'),
 ('ORIGINAL_PACKAGE=0xa3d976d69b15f3a01cb3e428c0f55ccb582392223b3e19f66baf69159553fd92','ORIGINAL_PACKAGE=$OLD_PACKAGE'),
 ('TESTNET_CHAIN_ID=4c78adac','TESTNET_CHAIN_ID=$LOCAL_CHAIN_ID'),
 (real_council,'$COUNCIL'),
 ('\$SUI client upgrade \$CHECKOUT_DIR/move','\$SUI client test-upgrade --build-env testnet --pubfile-path $PUBFILE \$CHECKOUT_DIR/move'),
 ('DEPLOYER_SUI_CONFIG_DIR=PASTE_THE_FOLDER_THAT_HOLDS_THE_DEPLOYER_CLIENT_YAML_HERE','DEPLOYER_SUI_CONFIG_DIR=$HARNESS/keys-deployer'),
 ('NEW_PACKAGE=PASTE_THE_PUBLISHED_PACKAGE_ID_FROM_STEP_1_2_HERE','NEW_PACKAGE=\$(node -e \'const raw=require("fs").readFileSync(process.argv[1],"utf8");const result=JSON.parse(raw.slice(raw.match(/^\\{\\s*$/m).index));console.log(result.objectChanges.find(change=>change.type==="published").packageId)\' \$RESULTS_DIR/1-upgrade.json)'),
 ('WITHDRAW_AMOUNT_MIST=PASTE_THE_AMOUNT_IN_MIST_HERE','WITHDRAW_AMOUNT_MIST=100000000'),
 ('WITHDRAW_RECIPIENT=PASTE_THE_RECIPIENT_ADDRESS_HERE','WITHDRAW_RECIPIENT=$USER_ADDRESS'),
 ('FEE_FUNCTION=PASTE_ONE_OF_THE_FOUR_SETTER_NAMES_HERE','FEE_FUNCTION=set_permit_fee'),
 ('NEW_FEE_MIST=PASTE_THE_NEW_FEE_IN_MIST_HERE','NEW_FEE_MIST=2000000'),
]
with open(out,'w') as f:
    for number,block in enumerate(blocks,1):
        for old,new in subs: block=block.replace(old,new)
        assert 'PASTE_' not in block, block
        first=re.sub(r'[^A-Za-z0-9 _.:=-]','',block.strip().splitlines()[0])[:80]
        f.write('echo; echo "##### BLOCK %d: %s"\n' % (number, first))
        f.write(block)
print(len(blocks),'blocks')
PY
echo "--- running the owner session in an interactive zsh (no rc files) ---"
env -i HOME=$FAKE_HOME PATH=$(dirname "$(command -v mise)"):$(dirname "$(command -v node)"):/usr/bin:/bin:/usr/sbin:/sbin TERM=dumb \
  MISE_TRUSTED_CONFIG_PATHS=$WORK MISE_YES=1 \
  zsh -f -i < $HARNESS/owner-session.zsh 2>&1
echo "--- harness end ---"
pkill -f "fullnode-rpc-port 9300"

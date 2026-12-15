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
ORIGINAL_LOCAL_PACKAGE=$OLD_PACKAGE
# Bring the upgrade key to version 3 like testnet (same ffe1257 code upgraded twice), so the page's
# "version 3" guards are tested as written. OLD_PACKAGE becomes the version 3 ID (stands for 0xa0c4…).
for repeat in 1 2; do
  (cd $WORK/checkout/move && as deployer test-upgrade --build-env testnet --pubfile-path $PUBFILE --upgrade-capability $UPGRADE_CAP --gas-budget 5000000000 --json > $HARNESS/pre-upgrade.json 2>>$HARNESS/publish.err)
  OLD_PACKAGE=$(python3 -c "import json;d=json.load(open('$HARNESS/pre-upgrade.json'));print([c['packageId'] for c in d['objectChanges'] if c['type']=='published'][0])")
done
echo "original package $ORIGINAL_LOCAL_PACKAGE, version 3 package $OLD_PACKAGE, treasury $TREASURY, cap $UPGRADE_CAP"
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

# Extract the zsh blocks and build the sessions. Each session is one interactive zsh, like one terminal.
export DEPLOYER COUNCIL TREASURY UPGRADE_CAP OLD_PACKAGE ORIGINAL_LOCAL_PACKAGE LOCAL_CHAIN_ID PUBFILE HARNESS USER_ADDRESS
python3 - "$RUNBOOK" "$HARNESS" <<'PY'
import os,re,sys
runbook,harness=sys.argv[1:]
environment=os.environ
text=open(runbook).read()
page_blocks=re.findall(r'```zsh\n(.*?)```', text, re.S)
assert len(page_blocks)==35, len(page_blocks)
real_council='0xeab2e573ba3de1b401be8762d557e4284c89424352f9ce567d78cff4390b105a'
substitutions=[
 ('DEPLOYER=0x358b0ce1d7bc4f6a83f9c1e4a6ed7d63b0207a623ad9e9531e0a70b87f6cfeab','DEPLOYER='+environment['DEPLOYER']),
 ('TREASURY=0xa99388ee8f71cc799720e916b15ea0a3514b6a44f352ce0283d7b694f844c7e5','TREASURY='+environment['TREASURY']),
 ('UPGRADE_CAP=0xbbe9d7f59c962068b764f97d2e99e4bfd8bfe85a8db77bc98fa53ab8a7d8c7b5','UPGRADE_CAP='+environment['UPGRADE_CAP']),
 ('CURRENT_PACKAGE=0xa0c4c3937d15c04ef024372d81c26a4272dc7b18b4e6fdcace30148e843ec9ec','CURRENT_PACKAGE='+environment['OLD_PACKAGE']),
 ('ORIGINAL_PACKAGE=0xa3d976d69b15f3a01cb3e428c0f55ccb582392223b3e19f66baf69159553fd92','ORIGINAL_PACKAGE='+environment['ORIGINAL_LOCAL_PACKAGE']),
 ('TESTNET_CHAIN_ID=4c78adac','TESTNET_CHAIN_ID='+environment['LOCAL_CHAIN_ID']),
 (real_council,environment['COUNCIL']),
 ('client upgrade $CHECKOUT_DIR/move','client test-upgrade --build-env testnet --pubfile-path '+environment['PUBFILE']+' $CHECKOUT_DIR/move'),
 ('WITHDRAW_AMOUNT_MIST=PASTE_THE_AMOUNT_IN_MIST_HERE','WITHDRAW_AMOUNT_MIST=100000000'),
 ('WITHDRAW_RECIPIENT=PASTE_THE_RECIPIENT_ADDRESS_HERE','WITHDRAW_RECIPIENT='+environment['USER_ADDRESS']),
 ('FEE_FUNCTION=PASTE_ONE_OF_THE_FOUR_SETTER_NAMES_HERE','FEE_FUNCTION=set_permit_fee'),
 ('NEW_FEE_MIST=PASTE_THE_NEW_FEE_IN_MIST_HERE','NEW_FEE_MIST=2000000'),
]
deployer_paste=('DEPLOYER_SUI_CONFIG_DIR=PASTE_THE_FOLDER_THAT_HOLDS_THE_DEPLOYER_CLIENT_YAML_HERE','DEPLOYER_SUI_CONFIG_DIR='+harness+'/keys-deployer')
def block(index, keep_paste=False):
    body=page_blocks[index]
    for old,new in substitutions: body=body.replace(old,new)
    if not keep_paste: body=body.replace(*deployer_paste)
    label=re.sub(r'[^A-Za-z0-9 _.:=-]','',body.strip().splitlines()[0])[:70]
    return 'echo; echo "##### page block %d%s: %s"\n' % (index, ' (PASTE line left in)' if keep_paste else '', label) + body
# test-upgrade records the local publication in its own file; a real `sui client upgrade` rewrites
# Published.toml (proven by the reviewer). Mirror that so step 0's "after step 1" pointers are exercised.
simulate_published_toml='echo; echo "===== harness: rewrite Published.toml version 3 to 4, as the real sui client upgrade does"\n/usr/bin/sed -i "" -e "s/^version = 3$/version = 4/" $CHECKOUT_DIR/move/Published.toml\n'
def note(text): return 'echo; echo "===== %s"\n' % text
SETUP,LOST,CHECK_01,PASTE_02,CHECK_02,SWITCH_02=0,1,2,3,4,5
MEMBERS_03,COUNCIL_03,COPY_03,CHECKOUT_04,CHAIN_05=6,7,8,9,10
DRY_11,UPGRADE_12,CHECK_13=11,12,13
DRY_21,PROPOSE_21,CHECK_22=14,15,16
BUILD_31,SIGN_32,SEND_32,CHECK_33=17,18,19,20
CHECK_41,SEND_42,CHECK_43=21,22,23
PROVE_5A,PROVE_5B,RECORD_6=24,25,26
WITHDRAW_PASTE,WITHDRAW_BUILD,WITHDRAW_SEND=27,28,29
FEE_PASTE,FEE_BUILD,FEE_SEND=30,31,32
UPGRADE_BUILD,UPGRADE_SEND=33,34
sessions={
 # Terminal 1: checks, step 1, then the pasted-twice cases for step 1 and step 0.
 '1-first-terminal':[note('terminal 1: setup, step 0, lost-place before anything'),block(SETUP),block(CHECK_01),block(PASTE_02),block(CHECK_02),block(SWITCH_02),block(MEMBERS_03),block(COUNCIL_03),block(COPY_03),block(CHECKOUT_04),block(CHAIN_05),block(LOST),
   note('step 1'),block(DRY_11),block(UPGRADE_12),simulate_published_toml,block(CHECK_13),
   note('PASTED TWICE: 1.1 and 1.2 again (expect STOP, no second version)'),block(DRY_11),block(UPGRADE_12),block(CHECK_13),
   note('STEP 0 AGAIN after step 1 (expect the pointers to If you lost your place)'),block(CHECKOUT_04),block(CHAIN_05),block(LOST)],
 # Terminal 2: the new-terminal mistakes. No step 0.2, then 0.2 with the PASTE line left in.
 '2-new-terminal-mistakes':[note('terminal 2: setup only, then deployer blocks without step 0.2 (expect STOP each time)'),block(SETUP),block(LOST),block(DRY_21),block(PROPOSE_21),block(CHECK_41),block(SEND_42),block(PROVE_5A),block(PROVE_5B),block(DRY_11),block(UPGRADE_12),block(CHECK_02),block(SWITCH_02),
   note('step 0.2 with the PASTE line left in (expect STOP, no folder created)'),block(PASTE_02,keep_paste=True),block(CHECK_02,keep_paste=True),block(SWITCH_02,keep_paste=True),block(DRY_21)],
 # Terminal 3: nothing pasted at all (no setup block): every kind of block.
 '3-no-setup':[note('terminal 3: no setup block at all (expect command not found, no sui run)')]+[block(index) for index in (LOST,CHECK_01,CHECK_02,MEMBERS_03,COUNCIL_03,CHAIN_05,DRY_11,UPGRADE_12,DRY_21,PROPOSE_21,BUILD_31,SIGN_32,SEND_32,CHECK_41,SEND_42,PROVE_5A,WITHDRAW_BUILD,WITHDRAW_SEND)],
 # Terminal 4: setup pasted, but mise does not load .mise.toml (untrusted): every member and reader command must STOP.
 '4-mise-not-loaded':[note('terminal 4: setup block with .mise.toml not loaded (expect STOP)'),block(SETUP),block(CHECK_01),block(LOST),block(MEMBERS_03),block(COUNCIL_03),block(BUILD_31),block(SIGN_32),block(SEND_32),block(CHECK_41)],
 # Terminal 5: a new terminal after step 1, done right: steps 2 to 6, pasted-twice cases, and the council actions.
 '5-new-terminal-steps-2-to-6':[note('terminal 5: new terminal done right'),block(SETUP),block(PASTE_02),block(CHECK_02),block(LOST),
   note('step 2'),block(DRY_21),block(PROPOSE_21),note('PASTED TWICE: 2.1 send'),block(PROPOSE_21),block(CHECK_22),block(LOST),
   note('step 3'),block(BUILD_31),block(SIGN_32),block(SEND_32),note('PASTED TWICE: 3.2 send'),block(SEND_32),block(CHECK_33),block(LOST),
   note('step 4'),block(CHECK_41),block(SEND_42),note('PASTED TWICE: 4.2'),block(SEND_42),block(CHECK_43),block(LOST),
   note('step 5 and 6'),block(PROVE_5A),block(PROVE_5B),block(RECORD_6),
   note('later: withdraw'),block(WITHDRAW_PASTE),block(WITHDRAW_BUILD),block(WITHDRAW_SEND),
   note('later: fee'),block(FEE_PASTE),block(FEE_BUILD),block(FEE_SEND),
   note('later: council upgrade'),block(UPGRADE_BUILD),block(UPGRADE_SEND),block(LOST)],
}
for name,parts in sessions.items():
    open(os.path.join(harness,name+'.zsh'),'w').write(''.join(parts))
print('page blocks:',len(page_blocks),'sessions:',', '.join(sessions))
PY
run_session() { # name, trust (yes|no)
  local trusted_paths=$WORK; [ "$2" = no ] && trusted_paths=/nonexistent
  echo; echo "################################ SESSION $1"
  env -i HOME=$FAKE_HOME PATH=$(dirname "$(command -v mise)"):$(dirname "$(command -v node)"):/usr/bin:/bin:/usr/sbin:/sbin TERM=dumb \
    MISE_TRUSTED_CONFIG_PATHS=$trusted_paths MISE_YES=0 \
    zsh -f -i < $HARNESS/$1.zsh 2>&1 | tee -a $HARNESS/session-output.log
}
list_working_folder() { (cd $WORK && find . -maxdepth 1 | sort | tr '\n' ' '); echo; ls -a $FAKE_HOME | tr '\n' ' '; echo; }
echo "working folder before: $(list_working_folder)"
run_session 1-first-terminal yes
run_session 2-new-terminal-mistakes yes
run_session 3-no-setup yes
run_session 4-mise-not-loaded no
run_session 5-new-terminal-steps-2-to-6 yes
echo
echo "################################ KEY-PROMPT AND STRAY-FILE CHECK"
echo "working folder after: $(list_working_folder)"
if /usr/bin/grep -qiE "create one|recovery phrase|Generated new keypair|secret recovery" $HARNESS/session-output.log 2>/dev/null; then echo "FAIL a key prompt or a recovery phrase appeared"; else echo "no key prompt and no recovery phrase in any session"; fi
find $WORK -maxdepth 2 \( -name 'client.yaml' -o -name 'sui.keystore' -o -name 'PASTE_*' \) -not -path "*/checkout/*" | sed 's/^/STRAY FILE: /'
[ -d $FAKE_HOME/.sui ] && echo "STRAY: $FAKE_HOME/.sui was created" || echo "no ~/.sui created in the fake home"
# Control: the old page's failure mode (sui with an empty SUI_CONFIG_DIR) does reach the prompt, so the
# detector above is not vacuous. Run in a throwaway home, answering "n" so no key is made.
mkdir -p $HARNESS/control-home
control_output=$(cd $HARNESS/control-home && printf 'n\n' | env -i HOME=$HARNESS/control-home PATH=/usr/bin:/bin SUI_CONFIG_DIR= $SUI client active-address 2>&1)
if printf '%s' "$control_output" | /usr/bin/grep -qi "create one"; then echo "control: an empty SUI_CONFIG_DIR does reach the create-a-key prompt (detector works)"; else echo "control: prompt not reproduced: $control_output"; fi
echo "--- harness end ---"
pkill -f "fullnode-rpc-port 9300"

#!/bin/bash
# Reads and dry runs only, on testnet, for scripts/earlier-package-handover.mjs:
#   1. `status` and `check` from a throwaway copy of the owner's layout (~/tmp/agentcivics in a
#      fake HOME) whose key folders hold throwaway keys, never a real one. Both must refuse
#      cleanly: "REFUSED: …", what to do, "Nothing was sent.", exit 2, and no key prompt.
#   2. The deployer's upgrade as a dry run (`sui client upgrade … --dry-run --sender <deployer>`)
#      from a throwaway folder, on a clean clone of this branch's HEAD: it must succeed and
#      give version 4. A dry run signs nothing and sends nothing.
# Sends no transaction and asks no faucet. Never opens ~/.sui or any keystore it did not create.
set -u
SUI=/opt/homebrew/bin/sui
TESTNET_RPC=https://fullnode.testnet.sui.io:443
DEPLOYER=0x358b0ce1d7bc4f6a83f9c1e4a6ed7d63b0207a623ad9e9531e0a70b87f6cfeab
UPGRADE_CAP=0xbbe9d7f59c962068b764f97d2e99e4bfd8bfe85a8db77bc98fa53ab8a7d8c7b5
REPO=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
[ -z "$(git -C $REPO status --porcelain --untracked-files=no)" ] || { echo "ABORT: commit your changes first; this run uses this branch's HEAD"; exit 1; }
HARNESS=$(mktemp -d -t agentcivics-handover-testnet-reads)
FAKE_HOME=$HARNESS/home
WORK=$FAKE_HOME/tmp/agentcivics
echo "working folder: $HARNESS"
FAILURES=0
pass() { echo "PASS $1"; }
fail() { echo "FAIL $1"; FAILURES=$((FAILURES + 1)); }

# A folder with one throwaway key and one environment, testnet.
make_identity() { # folder
  local config_dir=$1; mkdir -p $config_dir
  printf 'y\n%s\ntestnet\n0\n' $TESTNET_RPC | SUI_CONFIG_DIR=$config_dir $SUI client --client.config $config_dir/client.yaml active-address >/dev/null 2>&1
  local active_address; active_address=$(/usr/bin/grep '^active_address' $config_dir/client.yaml | cut -d'"' -f2)
  printf 'keystore:\n  File: %s/sui.keystore\nenvs:\n  - alias: testnet\n    rpc: "%s"\n    ws: ~\n    basic_auth: ~\nactive_env: testnet\nactive_address: "%s"\n' $config_dir $TESTNET_RPC $active_address > $config_dir/client.yaml
}
for folder in $FAKE_HOME/.sui/sui_config $WORK/keys/member-1 $WORK/keys/member-2 $WORK/keys/member-3 $HARNESS/reader; do make_identity $folder; done
SUI_CONFIG_DIR=$HARNESS/reader $SUI client chain-identifier | /usr/bin/grep -q '^Hex: 4c78adac$' || { echo "ABORT: the throwaway folder does not reach testnet"; exit 1; }

# The owner's layout, with this branch's HEAD as the checkout and the real council values.
git clone -q $REPO $WORK/checkout && git -C $WORK/checkout checkout -q --detach $(git -C $REPO rev-parse HEAD)
mkdir -p $WORK/council && cp $REPO/move-robot/council.testnet.json $WORK/council/council.json
python3 - $REPO/move-robot/council.testnet.json > $WORK/.mise.toml <<'PY'
import json, sys
council = json.load(open(sys.argv[1]))
print('[env]\nCOUNCIL_DIR = "{{env.HOME}}/tmp/agentcivics/council"')
for index, member in enumerate(council['members'], 1):
    print(f'MEMBER_{index}_KEYS = "{{{{env.HOME}}}}/tmp/agentcivics/keys/member-{index}"')
    print(f'MEMBER_{index}_ADDRESS = "{member["address"]}"')
    print(f'MEMBER_{index}_PUBLIC_KEY = "{member["publicKey"]}"')
PY
# The page's setup block, as written: the checkout already holds the reviewed commands, so it is
# not moved; it installs the node modules, writes deployer.env and reviewed-commands.txt.
python3 -c "import re,sys;print([block for block in re.findall(r'\`\`\`zsh\n(.*?)\`\`\`',open(sys.argv[1]).read(),re.S) if 'npm ci' in block][0],end='')" $REPO/docs/runbooks/earlier-package-council-handover.md > $HARNESS/setup-block.zsh
setup_output=$(cd $FAKE_HOME && HOME=$FAKE_HOME zsh -f $HARNESS/setup-block.zsh 2>&1); echo "----- setup block"; echo "$setup_output"
[[ $setup_output == *"OK the checkout already holds the reviewed commands"* && $setup_output == *"OK the commands are the reviewed ones" ]] && pass "the page's setup block finds the reviewed commands at HEAD" || fail "the page's setup block"
find $HARNESS -name client.yaml | sort > $HARNESS/client-yaml-before.txt

for subcommand in status check; do
  output=$(cd $WORK && HOME=$FAKE_HOME MISE_TRUSTED_CONFIG_PATHS=$WORK node $WORK/checkout/scripts/earlier-package-handover.mjs $subcommand < /dev/null 2>&1); exit_code=$?
  echo "----- $subcommand (exit $exit_code)"; echo "$output"
  if [ $exit_code = 2 ] && [[ $output == *"REFUSED: member 1's folder's active address is "*", not 0xae7312011e3609f66e18c6b22bbf2900bdcb082ebc453989ea7423f446db4d86."* ]] && [[ $output == *"What to do:"* ]] && [[ $output == *"Nothing was sent." ]] && [[ $output != *"recovery phrase"* ]] && [[ $output != *"Generate new"* ]]; then
    pass "$subcommand refuses cleanly with throwaway keys on testnet"
  else
    fail "$subcommand did not refuse as expected"
  fi
done
find $HARNESS -name client.yaml | sort | cmp -s - $HARNESS/client-yaml-before.txt && pass "no new client.yaml" || fail "a client.yaml was created"

# The deployer's upgrade, simulated, from a clean clone of HEAD (move/ identical to 038199f).
git -C $WORK/checkout diff --quiet 038199f6825d80ea2707a2a15e8e2e3b9d40b2b0 -- move && pass "move/ at HEAD is identical to 038199f" || fail "move/ at HEAD differs from 038199f"
upgrade_output=$(SUI_CONFIG_DIR=$HARNESS/reader $SUI client upgrade $WORK/checkout/move --upgrade-capability $UPGRADE_CAP --gas-budget 2000000000 --sender $DEPLOYER --dry-run --json 2>&1)
echo "$upgrade_output" > $HARNESS/upgrade-dry-run.json
python3 - $HARNESS/upgrade-dry-run.json $DEPLOYER $UPGRADE_CAP <<'PY' && pass "the deployer's upgrade dry run succeeds, gives version 4 and publishes exactly the five modules" || fail "the deployer's upgrade dry run"
import json, sys
text = open(sys.argv[1]).read()
start = next(index for index, line in enumerate(text.splitlines()) if line.strip() in ('{', '['))
result = json.loads('\n'.join(text.splitlines()[start:]))
status = result['effects']['status']
published = [change for change in result['objectChanges'] if change['type'] == 'published']
upgrade_key = [change for change in result['objectChanges'] if change.get('objectId') == sys.argv[3]]
print('status:', status, '| sender:', result['input']['sender'] if 'input' in result else '?',
      '| new package:', published[0]['packageId'] if published else None, 'version', published[0]['version'] if published else None,
      '| upgrade key owner:', upgrade_key[0].get('owner') if upgrade_key else None,
      '| modules:', ', '.join(sorted(published[0].get('modules', []))) if published else None)
expected_modules = ['agent_memory', 'agent_moderation', 'agent_refusal', 'agent_registry', 'agent_reputation']
sys.exit(0 if status['status'] == 'success' and published and str(published[0]['version']) == '4' and sorted(published[0].get('modules', [])) == expected_modules else 1)
PY
[ -z "$(git -C $WORK/checkout status --porcelain)" ] && pass "the dry run changed no file in the checkout" || fail "the dry run changed the checkout"
# prove compiles a copy of the proven tree exported from git into a temporary folder, not the
# checkout. The same, simulated here before the upgrade: the copy's Published.toml names version 3,
# which is what the upgrade key holds on testnet today.
PROVEN_COPY=$(mktemp -d -t agentcivics-proven-move)
git -C $WORK/checkout archive --format=tar 038199f6825d80ea2707a2a15e8e2e3b9d40b2b0 move | tar -x -C $PROVEN_COPY
copy_output=$(SUI_CONFIG_DIR=$HARNESS/reader $SUI client upgrade $PROVEN_COPY/move --upgrade-capability $UPGRADE_CAP --gas-budget 2000000000 --sender $DEPLOYER --dry-run --json 2>&1)
echo "$copy_output" > $HARNESS/upgrade-dry-run-from-copy.json
python3 - $HARNESS/upgrade-dry-run-from-copy.json <<'PY' && pass "the same dry run from a copy of the proven tree outside the checkout succeeds, version 4" || fail "the dry run from a copy of the proven tree"
import json, sys
lines = open(sys.argv[1]).read().splitlines()
start = next(index for index, line in enumerate(lines) if line.strip() in ('{', '['))
result = json.loads('\n'.join(lines[start:]))
published = [change for change in result['objectChanges'] if change['type'] == 'published']
print('from the copy: status', result['effects']['status'], '| version', published[0]['version'] if published else None)
sys.exit(0 if result['effects']['status']['status'] == 'success' and published and str(published[0]['version']) == '4' else 1)
PY
rm -rf $PROVEN_COPY
echo "failures: $FAILURES"
[ $FAILURES = 0 ]

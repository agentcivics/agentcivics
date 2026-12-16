#!/bin/bash
# Rehearses docs/runbooks/earlier-package-council-handover.md (one command per step) on a
# throwaway local network, from the owner's starting state:
#   ~/tmp/agentcivics/ in a fake HOME, with .mise.toml (trusted), council/council.json,
#   keys/member-1..3, the deployer's folder at ~/.sui/sui_config, and checkout/ at 5410cf4.
# The page's setup block and commands are taken from the page and typed, as written, into
# interactive zsh sessions in a real terminal (a pty); the confirmation word is typed when the
# command asks for it. Each step states what it expects; the run ends with PASS or FAIL per step.
#
# What differs from the owner's run, and why:
#   - HANDOVER_REHEARSAL_FILE names the local IDs (the script refuses it on testnet or mainnet);
#     with it the upgrade is `sui client test-upgrade --build-env testnet --pubfile-path …`,
#     because a local network cannot use the testnet entry of Published.toml;
#   - "origin" is a local clone. Its main is this branch's HEAD (commit your work first), and the
#     proven commit is 038199f; both get the throwaway council's file and a Published.toml naming
#     the local IDs, so the proven tree and main's move/ are still identical;
#   - after the upgrade the harness rewrites Published.toml as a real `sui client upgrade` does.
# Never touches testnet or the real ~/.sui. The only public-network contacts are two reads
# (`sui client chain-identifier` against the testnet and mainnet fullnodes) for the
# wrong-network refusals.
set -u
SUI=${SUI:-/opt/homebrew/bin/sui}
HARNESS=$(mktemp -d -t agentcivics-handover-commands)
echo "working folder: $HARNESS"
REPO=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
[ -z "$(git -C $REPO status --porcelain --untracked-files=no)" ] || { echo "ABORT: commit your changes first; the rehearsal uses this branch's HEAD as main"; exit 1; }
RUNBOOK=$REPO/docs/runbooks/earlier-package-council-handover.md
RPC=http://127.0.0.1:9300
FAUCET=http://127.0.0.1:9323/v2/gas
FAKE_HOME=$HARNESS/home
WORK=$FAKE_HOME/tmp/agentcivics
DEPLOYER_FOLDER=$FAKE_HOME/.sui/sui_config

pkill -f "fullnode-rpc-port 9300" 2>/dev/null; sleep 1
mkdir -p $HARNESS/node $WORK/council $WORK/keys
(cd $HARNESS && RUST_LOG=off SUI_CONFIG_DIR=$HARNESS/node nohup $SUI start --force-regenesis --fullnode-rpc-port 9300 --with-faucet=127.0.0.1:9323 > $HARNESS/localnet.log 2>&1 &)
for attempt in $(seq 1 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:9323)" = "200" ] && break; sleep 2; done

# A key folder whose only environment is the local node, under the alias "testnet".
make_identity() { # folder [rpc]
  local config_dir=$1 rpc=${2:-$RPC}; mkdir -p $config_dir
  printf 'y\n%s\ntestnet\n0\n' $RPC | SUI_CONFIG_DIR=$config_dir $SUI client --client.config $config_dir/client.yaml active-address >/dev/null 2>&1
  local active_address; active_address=$(/usr/bin/grep '^active_address' $config_dir/client.yaml | cut -d'"' -f2)
  printf 'keystore:\n  File: %s/sui.keystore\nenvs:\n  - alias: testnet\n    rpc: "%s"\n    ws: ~\n    basic_auth: ~\nactive_env: testnet\nactive_address: "%s"\n' $config_dir $rpc $active_address > $config_dir/client.yaml
}
as() { SUI_CONFIG_DIR=$1 $SUI client "${@:2}"; }
make_identity $DEPLOYER_FOLDER
for member in 1 2 3; do make_identity $WORK/keys/member-$member; done
make_identity $HARNESS/keys-user
for folder in $DEPLOYER_FOLDER $WORK/keys/member-1 $HARNESS/keys-user; do
  as $folder chain-identifier | /usr/bin/grep -q 4c78adac && { echo "ABORT: a harness folder reaches real testnet"; exit 1; }
done
DEPLOYER=$(as $DEPLOYER_FOLDER active-address); USER_ADDRESS=$(as $HARNESS/keys-user active-address)
public_key_of() { SUI_CONFIG_DIR=$1 $SUI keytool list --json 2>/dev/null | python3 -c "import json,sys;print(json.load(sys.stdin)[0]['publicBase64Key'])"; }
for member in 1 2 3; do
  eval MEMBER_${member}_ADDRESS=$(as $WORK/keys/member-$member active-address)
  eval MEMBER_${member}_PUBLIC_KEY=$(public_key_of $WORK/keys/member-$member)
done
COUNCIL=$(SUI_CONFIG_DIR=$WORK/keys/member-1 $SUI keytool multi-sig-address --pks $MEMBER_1_PUBLIC_KEY $MEMBER_2_PUBLIC_KEY $MEMBER_3_PUBLIC_KEY --weights 1 1 1 --threshold 2 --json | python3 -c "import json,sys;print(json.load(sys.stdin)['multisigAddress'])")
LOCAL_CHAIN_ID=$(as $DEPLOYER_FOLDER chain-identifier | tail -1 | awk '{print $NF}')
[ "$LOCAL_CHAIN_ID" = 4c78adac -o -z "$LOCAL_CHAIN_ID" ] && { echo "ABORT: not a localnet"; exit 1; }
echo "deployer $DEPLOYER council $COUNCIL chain $LOCAL_CHAIN_ID"
for folder in $DEPLOYER_FOLDER $HARNESS/keys-user; do as $folder faucet --url $FAUCET >/dev/null 2>&1; done; sleep 3

# Folders for the wrong paths: the deployer's key with another active address; an empty
# folder; a folder on mainnet and one on testnet (each holds a throwaway key only).
cp -R $DEPLOYER_FOLDER $HARNESS/keys-deployer-other-active
sed -i '' "s|$DEPLOYER_FOLDER|$HARNESS/keys-deployer-other-active|" $HARNESS/keys-deployer-other-active/client.yaml
OTHER_ADDRESS=$(SUI_CONFIG_DIR=$HARNESS/keys-deployer-other-active $SUI client new-address ed25519 --json 2>/dev/null | python3 -c "import json,sys;print(json.load(sys.stdin)['address'])")
as $HARNESS/keys-deployer-other-active switch --address $OTHER_ADDRESS >/dev/null
mkdir -p $HARNESS/empty-folder
make_identity $HARNESS/keys-on-mainnet https://fullnode.mainnet.sui.io:443
make_identity $HARNESS/keys-on-testnet https://fullnode.testnet.sui.io:443

# The owner's checkout: cloned from "origin", at 5410cf4 (no council file), clean.
git clone -q $REPO $HARNESS/origin
git clone -q $HARNESS/origin $WORK/checkout && git -C $WORK/checkout checkout -q -B main 5410cf4
[ -z "$(git -C $WORK/checkout diff 5410cf4 038199f -- move)" ] || { echo "ABORT: move/ differs between 5410cf4 and 038199f"; exit 1; }
# The "live" package: ffe1257 published by the deployer, upgraded twice so the key is at version 3.
git -C $WORK/checkout checkout -q ffe1257 -- move/sources
PUBFILE=$HARNESS/Pub.localnet.toml
(cd $WORK/checkout/move && as $DEPLOYER_FOLDER test-publish --build-env testnet --pubfile-path $PUBFILE --gas-budget 5000000000 --json > $HARNESS/publish.json 2>$HARNESS/publish.err)
eval $(python3 -c "
import json; d=json.load(open('$HARNESS/publish.json'))
for c in d['objectChanges']:
    if c['type']=='published': print('ORIGINAL_PACKAGE='+c['packageId'])
    elif c['type']=='created':
        t=c['objectType']
        for suffix,name in [('::Treasury','TREASURY'),('package::UpgradeCap','UPGRADE_CAP')]:
            if t.endswith(suffix): print(name+'='+c['objectId'])")
for repeat in 1 2; do
  (cd $WORK/checkout/move && as $DEPLOYER_FOLDER test-upgrade --build-env testnet --pubfile-path $PUBFILE --upgrade-capability $UPGRADE_CAP --gas-budget 5000000000 --json > $HARNESS/pre-upgrade.json 2>>$HARNESS/publish.err)
  CURRENT_PACKAGE=$(python3 -c "import json;d=json.load(open('$HARNESS/pre-upgrade.json'));print([c['packageId'] for c in d['objectChanges'] if c['type']=='published'][0])")
done
echo "original $ORIGINAL_PACKAGE, version 3 $CURRENT_PACKAGE, treasury $TREASURY, key $UPGRADE_CAP"
as $DEPLOYER_FOLDER send-funds --to $COUNCIL --amount 3000000000 --gas-budget 50000000 >/dev/null 2>&1
sleep 2
git -C $WORK/checkout checkout -q HEAD -- move/sources && git -C $WORK/checkout clean -q -fd -- move/sources
echo "checkout status (expect nothing): $(git -C $WORK/checkout status --porcelain --untracked-files=all)"

# origin: the proven commit stand-in (038199f) and main (this branch's HEAD), each with the
# throwaway council's file and a Published.toml naming the local IDs.
stand_in() { # base commit, message -> prints the new commit
  git -C $HARNESS/origin checkout -q --detach $1
  python3 - $HARNESS/origin "$COUNCIL" "$MEMBER_1_PUBLIC_KEY" "$MEMBER_2_PUBLIC_KEY" "$MEMBER_3_PUBLIC_KEY" "$MEMBER_1_ADDRESS" "$MEMBER_2_ADDRESS" "$MEMBER_3_ADDRESS" "$LOCAL_CHAIN_ID" "$CURRENT_PACKAGE" "$ORIGINAL_PACKAGE" "$UPGRADE_CAP" <<'PY'
import json,re,sys
root,address,k1,k2,k3,a1,a2,a3,chain,current,original,cap=sys.argv[1:]
council_path=root+'/move-robot/council.testnet.json'
council=json.load(open(council_path)); council['address']=address
for member,key,addr in zip(council['members'],[k1,k2,k3],[a1,a2,a3]): member['publicKey']=key; member['address']=addr
open(council_path,'w').write(json.dumps(council,indent=2)+'\n')
toml_path=root+'/move/Published.toml'; text=open(toml_path).read()
for key,value in [('chain-id',chain),('published-at',current),('original-id',original),('upgrade-capability',cap)]:
    text=re.sub(r'^%s = "[^"]*"'%key,'%s = "%s"'%(key,value),text,flags=re.M)
open(toml_path,'w').write(text)
PY
  git -C $HARNESS/origin -c user.name=harness -c user.email=harness@localhost commit -q -am "$2"
  git -C $HARNESS/origin rev-parse HEAD
}
PROVEN_STAND_IN=$(stand_in 038199f "harness: proven commit 038199f with local IDs")
MAIN_STAND_IN=$(stand_in $(git -C $REPO rev-parse HEAD) "harness: main with local IDs")
git -C $HARNESS/origin branch -q -f main $MAIN_STAND_IN
# On GitHub 038199f is an ancestor of main; here the stand-in is a side branch, fetched with main.
git -C $HARNESS/origin branch -q -f proven-stand-in $PROVEN_STAND_IN
# A main whose commands are not the reviewed ones: one byte added to scripts/deploy-robot.mjs.
git -C $HARNESS/origin checkout -q --detach $MAIN_STAND_IN && printf ' ' >> $HARNESS/origin/scripts/deploy-robot.mjs
git -C $HARNESS/origin -c user.name=harness -c user.email=harness@localhost commit -q -am "harness: main with an unreviewed change"
UNREVIEWED_MAIN=$(git -C $HARNESS/origin rev-parse HEAD)
[ -z "$(git -C $HARNESS/origin diff $PROVEN_STAND_IN $MAIN_STAND_IN -- move)" ] || { echo "ABORT: move/ differs between the proven stand-in and main"; exit 1; }
git -C $WORK/checkout cat-file -e $MAIN_STAND_IN 2>/dev/null && echo "UNEXPECTED: the checkout already has main" || echo "the checkout does not have main yet: the setup block's fetch must bring it"
cp $HARNESS/origin/move-robot/council.testnet.json $WORK/council/council.json
echo '{}' > $WORK/council/deployment.json
cat > $WORK/.mise.toml <<TOML
[env]
COUNCIL_DIR = "{{env.HOME}}/tmp/agentcivics/council"
MEMBER_1_KEYS = "{{env.HOME}}/tmp/agentcivics/keys/member-1"
MEMBER_2_KEYS = "{{env.HOME}}/tmp/agentcivics/keys/member-2"
MEMBER_3_KEYS = "{{env.HOME}}/tmp/agentcivics/keys/member-3"
MEMBER_1_ADDRESS = "$MEMBER_1_ADDRESS"
MEMBER_2_ADDRESS = "$MEMBER_2_ADDRESS"
MEMBER_3_ADDRESS = "$MEMBER_3_ADDRESS"
MEMBER_1_PUBLIC_KEY = "$MEMBER_1_PUBLIC_KEY"
MEMBER_2_PUBLIC_KEY = "$MEMBER_2_PUBLIC_KEY"
MEMBER_3_PUBLIC_KEY = "$MEMBER_3_PUBLIC_KEY"
SUI_CONFIG_DIR = "{{env.HOME}}/tmp/agentcivics/keys/member-1"
TOML
python3 - > $HARNESS/rehearsal.json <<PY
import json
print(json.dumps({"chainIdHex":"$LOCAL_CHAIN_ID","deployer":"$DEPLOYER","council":"$COUNCIL","treasury":"$TREASURY",
  "upgradeCap":"$UPGRADE_CAP","currentPackage":"$CURRENT_PACKAGE","originalPackage":"$ORIGINAL_PACKAGE",
  "provenCommit":"$PROVEN_STAND_IN","pubfilePath":"$PUBFILE"}, indent=2))
PY
find $FAKE_HOME -name client.yaml | sort > $HARNESS/client-yaml-before.txt

export HARNESS WORK FAKE_HOME RUNBOOK DEPLOYER_FOLDER USER_ADDRESS DEPLOYER COUNCIL TREASURY REPO MAIN_STAND_IN UNREVIEWED_MAIN
export NODE_DIR=$(dirname "$(command -v node)") MISE_DIR=$(dirname "$(command -v mise)") SUI
python3 - <<'PY'
import os,pty,re,select,signal,subprocess,sys,time
environment=os.environ
harness=environment['HARNESS']; work=environment['WORK']; fake_home=environment['FAKE_HOME']
text=open(environment['RUNBOOK']).read()
blocks=re.findall(r'```zsh\n(.*?)```',text,re.S)
setup_block=[block for block in blocks if 'deployer.env' in block and 'npm ci' in block]
assert len(setup_block)==1, 'the page must have exactly one setup block'
setup_block=setup_block[0]
command_of={}
for block in blocks:
    match=re.fullmatch(r'(node ~/tmp/agentcivics/checkout/scripts/earlier-package-handover\.mjs (\S+))\n',block)
    if match: command_of[match.group(2)]=match.group(1)
assert sorted(command_of)==sorted(['status','check','upgrade','propose','accept','send-key','prove']), command_of
print('page: one setup block and the commands', ', '.join(command_of))
session_environment={
 'HOME':fake_home,'TERM':'dumb','PATH':':'.join([environment['NODE_DIR'],environment['MISE_DIR'],'/opt/homebrew/bin','/usr/bin','/bin','/usr/sbin','/sbin']),
 'MISE_TRUSTED_CONFIG_PATHS':work,'HANDOVER_REHEARSAL_FILE':harness+'/rehearsal.json','LANG':'en_US.UTF-8',
}
log=open(harness+'/session-output.log','w')
results=[]
class Terminal:
    def __init__(self,name):
        self.name=name; self.counter=0
        self.pid,self.fd=pty.fork()
        if self.pid==0:
            os.chdir(fake_home); os.execve('/bin/zsh',['zsh','-f','-i'],session_environment)
        # No echo of typed lines: an expected text must come from what a command printed.
        self.send("stty -echo; unsetopt zle; PS1=''; PROMPT_EOL_MARK=''; echo __READY__\n"); self.read_until(r'\n__READY__',30)
        log.write('\n################ TERMINAL %s\n'%name)
    def send(self,data): os.write(self.fd,data.encode())
    def read_until(self,pattern,timeout,answer=None,interrupt_when=None,marker_line=None,resend_marker=True):
        buffer=''; deadline=time.time()+timeout; answered=False; interrupted=False
        while time.time()<deadline:
            ready,_,_=select.select([self.fd],[],[],1)
            if ready:
                try: chunk=os.read(self.fd,65536).decode(errors='replace')
                except OSError: break
                buffer+=chunk
                if answer is not None and not answered and re.search(r'Type \S+ and press Enter',buffer):
                    time.sleep(0.3); self.send(answer+'\n'); answered=True
                if interrupt_when is not None and not interrupted and interrupt_when in buffer:
                    # Ctrl-C, as a person would press it. zsh then drops the rest of the line, so
                    # the marker is typed again on its own line.
                    time.sleep(0.5); self.send('\x03'); interrupted=True
                    if resend_marker: time.sleep(1); self.send(marker_line)
                if re.search(pattern,buffer): return buffer.replace('\r','')
        return buffer.replace('\r','')+'\n[harness: timed out]'
    def run(self,label,commands,expect_exit=None,expect_text=(),answer=None,timeout=900,harness_step=False,interrupt_when=None,resend_marker=True,typed_ahead=None,unexpected_text=()):
        self.counter+=1
        marker='__DONE_%d__'%self.counter
        # The marker goes on the command's own line: a separate line would wait in the terminal's
        # input and be read by the command's confirmation prompt as the answer.
        self.send(commands.rstrip('\n')+'; echo "__DONE_$((%d))__ exit=$?"\n'%self.counter)
        # A person who types the word at once, before any output and before the dry run.
        if typed_ahead is not None: time.sleep(0.5); self.send(typed_ahead+'\n')
        output=self.read_until(re.escape(marker)+r' exit=\d+',timeout,answer,interrupt_when,'echo "__DONE_$((%d))__ exit=$?"\n'%self.counter,resend_marker)
        exit_match=re.search(re.escape(marker)+r' exit=(\d+)',output)
        exit_code=int(exit_match.group(1)) if exit_match else None
        log.write('\n===== %s [%s]%s\n%s\n'%(label,self.name,' (answer typed: %r)'%answer if answer is not None else '',output))
        log.flush()
        if harness_step: return output
        problems=[]
        if expect_exit is not None and exit_code!=expect_exit: problems.append('exit %s, expected %s'%(exit_code,expect_exit))
        for expected in expect_text:
            if expected not in output: problems.append('missing %r'%expected)
        for unexpected in unexpected_text:
            if unexpected in output: problems.append('unexpected %r'%unexpected)
        results.append((self.name,label,'PASS' if not problems else 'FAIL',', '.join(problems)))
        print('%s %s: %s %s'%('PASS' if not problems else 'FAIL',self.name,label,'; '.join(problems)),flush=True)
        return output
    def close(self):
        self.send('exit\n'); time.sleep(1)
        try: os.kill(self.pid,signal.SIGKILL)
        except ProcessLookupError: pass

def step(terminal,label,command,**expect): return terminal.run(label,command_of[command] if command in command_of else command,**expect)
def harness_do(terminal,label,shell): return terminal.run('harness: '+label,shell,harness_step=True)
NEXT=lambda command: 'NEXT: '+command_of[command]
REFUSED='REFUSED:'; NOTHING='Nothing was sent.'

# The page's fingerprint must be the one of this branch's HEAD (the files as committed).
page_hash_match=re.search(r'^REVIEWED_COMMANDS=(\S+)$',setup_block,re.M)
page_files_match=re.search(r'git hash-object -- (.*?) 2>/dev/null',setup_block)
page_hash=page_hash_match.group(1) if page_hash_match else 'none on the page'
page_files=page_files_match.group(1).split() if page_files_match else []
script_files_match=re.search(r"const REVIEWED_FILES = \[(.*?)\];",open(environment['REPO']+'/scripts/earlier-package-handover.mjs').read())
script_files=script_files_match.group(1).replace("'",'').replace(' ','').split(',') if script_files_match else ['none in the script']
blob_list=''.join(subprocess.run(['git','-C',environment['REPO'],'rev-parse','HEAD:'+path],capture_output=True,text=True).stdout for path in page_files)
head_hash=subprocess.run(['git','hash-object','--stdin'],input=blob_list,capture_output=True,text=True).stdout.strip()
problems=([] if head_hash==page_hash else ['page %s, HEAD %s'%(page_hash,head_hash)])+([] if page_files==script_files else ['page lists %s, the script %s'%(page_files,script_files)])
results.append(('page','the fingerprint on the page is that of HEAD, and lists the script\'s files','PASS' if not problems else 'FAIL',', '.join(problems)))
print('%s page: the fingerprint on the page is that of HEAD (%s) %s'%('PASS' if not problems else 'FAIL',head_hash,'; '.join(problems)),flush=True)

first=Terminal('terminal-1')
UNCHANGED_AFTER_STOP='test ! -e ~/tmp/agentcivics/deployer.env && test ! -e ~/tmp/agentcivics/reviewed-commands.txt && test ! -e ~/tmp/agentcivics/checkout/node_modules && echo "UNCHANGED no deployer.env, no reviewed-commands.txt, no node_modules"'
harness_do(first,'an untracked file in the checkout (still at 5410cf4)','print notes > ~/tmp/agentcivics/checkout/notes.txt')
first.run('setup block STOP: local changes, nothing after it runs',setup_block,expect_exit=1,expect_text=('STOP the checkout has local changes: nothing was changed',),unexpected_text=('OK node modules','OK the commands'))
first.run('after that STOP: nothing was written or installed',UNCHANGED_AFTER_STOP,expect_exit=0,expect_text=('UNCHANGED',))
harness_do(first,'untracked file removed; origin/main is a commit with one byte changed in scripts/deploy-robot.mjs','rm ~/tmp/agentcivics/checkout/notes.txt; git -C %s/origin branch -q -f main %s'%(harness,environment['UNREVIEWED_MAIN']))
first.run('setup block STOP: origin/main does not hold the reviewed commands',setup_block,expect_exit=1,expect_text=('STOP origin/main does not hold the reviewed commands',),unexpected_text=('OK node modules','OK the commands'))
first.run('after that STOP: nothing was written or installed',UNCHANGED_AFTER_STOP,expect_exit=0,expect_text=('UNCHANGED',))
step(first,'check after that STOP','check',expect_exit=2,expect_text=(REFUSED,'reviewed-commands.txt does not exist',NOTHING))
harness_do(first,'origin/main is the reviewed main again','git -C %s/origin branch -q -f main %s'%(harness,environment['MAIN_STAND_IN']))
first.run('setup block (page)',setup_block,expect_exit=0,expect_text=('OK the checkout was moved to origin/main','OK node modules installed','DEPLOYER_SUI_CONFIG_DIR='+environment['DEPLOYER_FOLDER'],'OK the commands are the reviewed ones'))
first.run('setup block pasted again: not moved',setup_block,expect_exit=0,expect_text=('OK the checkout already holds the reviewed commands','OK the commands are the reviewed ones'))
first.run('npm ran no install script and skipped the optional binary','test ! -e ~/tmp/agentcivics/checkout/node_modules/@resvg/resvg-js-darwin-arm64 && echo "NO NATIVE BINARY"',expect_exit=0,expect_text=('NO NATIVE BINARY',))
step(first,'status before anything','status',expect_exit=0,expect_text=(NEXT('upgrade'),'state: nothing has landed yet'))
step(first,'check','check',expect_exit=0,expect_text=('OK every check passed. NEXT: '+command_of['upgrade'],))
step(first,'check again','check',expect_exit=0,expect_text=('OK every check passed',))
harness_do(first,'a file that runs is changed after the setup (one byte in scripts/deploy-robot.mjs)','print -n " " >> ~/tmp/agentcivics/checkout/scripts/deploy-robot.mjs')
step(first,'commands changed after the setup: check','check',expect_exit=2,expect_text=(REFUSED,'the checkout was moved or changed since',NOTHING))
step(first,'commands changed after the setup: upgrade','upgrade',expect_exit=2,expect_text=(REFUSED,'the checkout was moved or changed since',NOTHING))
harness_do(first,'restored','git -C ~/tmp/agentcivics/checkout checkout -- scripts/deploy-robot.mjs')
harness_do(first,'an ignored file under move/ (move/sources/build/extra.move)','mkdir -p ~/tmp/agentcivics/checkout/move/sources/build && print "module agent_civics::extra;" > ~/tmp/agentcivics/checkout/move/sources/build/extra.move; git -C ~/tmp/agentcivics/checkout status --porcelain --untracked-files=all')
step(first,'ignored file under move/: check','check',expect_exit=2,expect_text=(REFUSED,'files that git ignores sit under move/','move/sources/build/extra.move',NOTHING))
harness_do(first,'removed','rm -r ~/tmp/agentcivics/checkout/move/sources/build')
harness_do(first,'a committed change under move/ (Move.toml)','print "# changed" >> ~/tmp/agentcivics/checkout/move/Move.toml && git -C ~/tmp/agentcivics/checkout -c user.name=harness -c user.email=harness@localhost commit -q -am "harness: committed change in move/"')
step(first,'committed change under move/: check','check',expect_exit=2,expect_text=(REFUSED,'not those of the proven commit','move/Move.toml',NOTHING))
harness_do(first,'back to main','git -C ~/tmp/agentcivics/checkout checkout -q --detach HEAD~1')
harness_do(first,'Published.toml names version 4 before the upgrade','/usr/bin/sed -i "" -e "s/^version = 3$/version = 4/" ~/tmp/agentcivics/checkout/move/Published.toml')
step(first,'Published.toml disagrees with the chain: check','check',expect_exit=2,expect_text=(REFUSED,'does not agree with the chain',NOTHING))
harness_do(first,'restored','git -C ~/tmp/agentcivics/checkout checkout -- move/Published.toml')
harness_do(first,'.mise.toml: member 2 and 3 folders swapped','cp ~/tmp/agentcivics/.mise.toml %s/mise.saved; python3 -c "import sys;p=sys.argv[1];t=open(p).read().replace(\'keys/member-2\',\'SWAP\').replace(\'keys/member-3\',\'keys/member-2\').replace(\'SWAP\',\'keys/member-3\');open(p,\'w\').write(t)" ~/tmp/agentcivics/.mise.toml'%harness)
step(first,'member folders swapped in .mise.toml','check',expect_exit=2,expect_text=(REFUSED,'set MEMBER_2_KEYS',NOTHING))
harness_do(first,'.mise.toml: members 2 and 3 swapped whole (folder, address, public key)','cp %s/mise.saved ~/tmp/agentcivics/.mise.toml; python3 -c "import sys;p=sys.argv[1];t=open(p).read().replace(\'MEMBER_2_\',\'SWAP_\').replace(\'MEMBER_3_\',\'MEMBER_2_\').replace(\'SWAP_\',\'MEMBER_3_\');open(p,\'w\').write(t)" ~/tmp/agentcivics/.mise.toml'%harness)
step(first,'members swapped whole in .mise.toml','check',expect_exit=2,expect_text=(REFUSED,'in the same order',NOTHING))
harness_do(first,'.mise.toml restored','cp %s/mise.saved ~/tmp/agentcivics/.mise.toml'%harness)
for command,earlier in [('propose','upgrade'),('accept','upgrade'),('send-key','upgrade'),('prove','upgrade')]:
    step(first,'out of order: %s before upgrade'%command,command,expect_exit=2,expect_text=(REFUSED,'run %s first'%command_of[earlier],NOTHING))
# The deployer folder: missing file, missing folder, empty folder, wrong active address, other key, exported value.
harness_do(first,'deployer.env removed','mv ~/tmp/agentcivics/deployer.env ~/tmp/agentcivics/deployer.env.saved')
step(first,'deployer.env missing','upgrade',expect_exit=2,expect_text=(REFUSED,'deployer.env does not exist','paste the setup block',NOTHING))
harness_do(first,'deployer.env names a folder that does not exist','print -r -- "DEPLOYER_SUI_CONFIG_DIR=%s/no-such-folder" >| ~/tmp/agentcivics/deployer.env'%harness)
step(first,'deployer folder missing','check',expect_exit=2,expect_text=(REFUSED,'holds no client.yaml, so no sui command was started',NOTHING))
harness_do(first,'deployer.env names an empty folder','print -r -- "DEPLOYER_SUI_CONFIG_DIR=%s/empty-folder" >| ~/tmp/agentcivics/deployer.env'%harness)
step(first,'deployer folder empty','upgrade',expect_exit=2,expect_text=(REFUSED,'holds no client.yaml, so no sui command was started',NOTHING))
harness_do(first,'deployer.env names the deployer key with another active address','print -r -- "DEPLOYER_SUI_CONFIG_DIR=%s/keys-deployer-other-active" >| ~/tmp/agentcivics/deployer.env'%harness)
step(first,'wrong active address (folder holds the key)','check',expect_exit=2,expect_text=(REFUSED,'active address is','client switch --address '+environment['DEPLOYER'],NOTHING))
harness_do(first,'deployer.env names member 2\'s folder','print -r -- "DEPLOYER_SUI_CONFIG_DIR=$HOME/tmp/agentcivics/keys/member-2" >| ~/tmp/agentcivics/deployer.env')
step(first,'wrong folder (does not hold the deployer)','upgrade',expect_exit=2,expect_text=(REFUSED,'does not hold '+environment['DEPLOYER'],NOTHING))
harness_do(first,'deployer.env names a folder on mainnet (a read: chain identifier)','print -r -- "DEPLOYER_SUI_CONFIG_DIR=%s/keys-on-mainnet" >| ~/tmp/agentcivics/deployer.env'%harness)
step(first,'wrong network: mainnet','check',expect_exit=2,expect_text=(REFUSED,'is mainnet',NOTHING))
harness_do(first,'deployer.env names a folder on testnet (a read: chain identifier)','print -r -- "DEPLOYER_SUI_CONFIG_DIR=%s/keys-on-testnet" >| ~/tmp/agentcivics/deployer.env'%harness)
step(first,'wrong network: testnet during a local rehearsal','check',expect_exit=2,expect_text=(REFUSED,'answers with chain 4c78adac',NOTHING))
harness_do(first,'deployer.env restored','mv ~/tmp/agentcivics/deployer.env.saved ~/tmp/agentcivics/deployer.env')
harness_do(first,'export a different DEPLOYER_SUI_CONFIG_DIR','export DEPLOYER_SUI_CONFIG_DIR=%s/keys-user'%harness)
step(first,'exported value differs from deployer.env','check',expect_exit=2,expect_text=(REFUSED,'this terminal exports DEPLOYER_SUI_CONFIG_DIR',NOTHING))
harness_do(first,'unset it','unset DEPLOYER_SUI_CONFIG_DIR')
harness_do(first,'run as the real thing (no rehearsal file): the local chain is not testnet','unset HANDOVER_REHEARSAL_FILE')
step(first,'wrong network: real mode on a local chain','check',expect_exit=2,expect_text=(REFUSED,'not testnet (4c78adac)',NOTHING))
harness_do(first,'rehearsal file again','export HANDOVER_REHEARSAL_FILE=%s/rehearsal.json'%harness)
harness_do(first,'.mise.toml not trusted','unset MISE_TRUSTED_CONFIG_PATHS')
step(first,'mise file not trusted','status',expect_exit=2,expect_text=(REFUSED,'not trusted','mise trust',NOTHING))
harness_do(first,'trusted again','export MISE_TRUSTED_CONFIG_PATHS=%s'%work)
harness_do(first,'council.json changed by one byte','cp ~/tmp/agentcivics/council/council.json %s/council.json.saved; print >> ~/tmp/agentcivics/council/council.json'%harness)
step(first,'council folder copy differs','check',expect_exit=2,expect_text=(REFUSED,'differ',NOTHING))
harness_do(first,'council.json restored','cp %s/council.json.saved ~/tmp/agentcivics/council/council.json'%harness)
harness_do(first,'move/ changed by one byte','print -n " " >> ~/tmp/agentcivics/checkout/move/sources/agent_registry.move')
step(first,'move/ changed by one byte: check','check',expect_exit=2,expect_text=(REFUSED,'local changes',' M move/sources/agent_registry.move',NOTHING))
step(first,'move/ changed by one byte: upgrade','upgrade',expect_exit=2,expect_text=(REFUSED,'local changes',NOTHING))
harness_do(first,'move/ restored','git -C ~/tmp/agentcivics/checkout checkout -- move/sources/agent_registry.move')
harness_do(first,'deployer keeps 1.5 SUI in coins (the rest to a throwaway address)',
  'AMOUNT=$(( $(SUI_CONFIG_DIR=$HOME/.sui/sui_config /opt/homebrew/bin/sui client gas --json | python3 -c "import json,sys;print(sum(int(c[\'mistBalance\']) for c in json.load(sys.stdin)[\'gasCoins\']))") - 1500000000 )); SUI_CONFIG_DIR=$HOME/.sui/sui_config /opt/homebrew/bin/sui client ptb --split-coins gas "[$AMOUNT]" --assign drained --transfer-objects "[drained]" @%s --gas-budget 50000000 >/dev/null; echo moved $AMOUNT'%environment['USER_ADDRESS'])
step(first,'too little SUI: check','check',expect_exit=2,expect_text=(REFUSED,'needs at least 2.1 SUI in coins',NOTHING))
step(first,'too little SUI: upgrade','upgrade',expect_exit=2,expect_text=(REFUSED,'needs at least 2.1 SUI in coins',NOTHING))
harness_do(first,'the deployer gets SUI back','SUI_CONFIG_DIR=%s/keys-user /opt/homebrew/bin/sui client ptb --split-coins gas "[100000000000]" --assign refund --transfer-objects "[refund]" @%s --gas-budget 50000000 >/dev/null; echo refunded'%(harness,environment['DEPLOYER']))
step(first,'upgrade, "no" typed','upgrade',answer='no',expect_exit=2,expect_text=('Dry run (sends nothing)','published package:',REFUSED,'you typed "no"',NOTHING))
step(first,'upgrade, only Enter pressed','upgrade',answer='',expect_exit=2,expect_text=(REFUSED,'you typed ""',NOTHING))
step(first,'upgrade, the word typed at once (before the dry run), then Enter','upgrade',typed_ahead='upgrade',answer='',expect_exit=2,expect_text=('Dry run (sends nothing)','thrown away',REFUSED,'you typed ""',NOTHING),unexpected_text=('status: success\n  digest',))
step(first,'upgrade, the word piped in','echo upgrade | '+command_of['upgrade'],expect_exit=2,expect_text=(REFUSED,'input is not a terminal',NOTHING))
step(first,'status after the refusals: nothing landed','status',expect_exit=0,expect_text=('state: nothing has landed yet','commands: the reviewed ones'))
step(first,'upgrade','upgrade',answer='upgrade',expect_exit=0,expect_text=('signed by: the deployer','modules: agent_memory, agent_moderation, agent_refusal, agent_registry, agent_reputation','status: success','new package:','(version 4)','WARN move/Published.toml names',NEXT('propose')))
step(first,'check after the upgrade, Published.toml not rewritten (local test-upgrade): goes on','check',expect_exit=0,expect_text=('WARN the local move/ files differ','does not agree with the chain','NEXT: '+command_of['propose']))
harness_do(first,'Published.toml rewritten as the real sui client upgrade does',
  'NEW_PACKAGE=$(python3 -c "import json,sys;print([c[\'packageId\'] for c in json.load(open(sys.argv[1]))[\'objectChanges\'] if c[\'type\']==\'published\'][0])" ~/tmp/agentcivics/results/1-upgrade.json); /usr/bin/sed -i "" -e "s/^published-at = .*/published-at = \\"$NEW_PACKAGE\\"/" -e "s/^version = 3$/version = 4/" ~/tmp/agentcivics/checkout/move/Published.toml; git -C ~/tmp/agentcivics/checkout status --short')
step(first,'upgrade typed again: no second version','upgrade',expect_exit=0,expect_text=('ALREADY DONE','Nothing was sent.',NEXT('propose')))
step(first,'check after the upgrade (Published.toml accepted)','check',expect_exit=0,expect_text=('rewritten by the upgrade, as expected','NEXT: '+command_of['propose']))
first.run('setup block pasted after the upgrade: not moved',setup_block,expect_exit=0,expect_text=('OK the checkout already holds the reviewed commands','OK the commands are the reviewed ones'))
first.close()

second=Terminal('terminal-2 (new terminal mid-way)')
step(second,'status in a new terminal','status',expect_exit=0,expect_text=(NEXT('propose'),'saved result of upgrade: success'))
step(second,'out of order: send-key before propose','send-key',expect_exit=2,expect_text=(REFUSED,'run %s first'%command_of['propose'],NOTHING))
step(second,'out of order: accept before propose','accept',expect_exit=2,expect_text=(REFUSED,'run %s first'%command_of['propose'],NOTHING))
step(second,'propose, Ctrl-C at the question','propose',interrupt_when='Type propose and press Enter',resend_marker=False,expect_exit=2,expect_text=('Dry run (sends nothing)',REFUSED,'Ctrl-C was pressed at the question',NOTHING))
step(second,'status after Ctrl-C: nothing was proposed','status',expect_exit=0,expect_text=(NEXT('propose'),))
step(second,'propose','propose',answer='propose',expect_exit=0,expect_text=('TreasuryAdminProposed','status: success',NEXT('accept')))
step(second,'propose typed again','propose',expect_exit=0,expect_text=('ALREADY DONE',NEXT('accept')))
harness_do(second,'accept will pause after the members sign, before sending','export HANDOVER_REHEARSAL_PAUSE_AFTER_SIGNING=yes')
step(second,'accept interrupted (Ctrl-C) between signing and sending','accept',answer='accept',interrupt_when='paused after signing',expect_exit=130,expect_text=('member 1 signed','member 2 signed','paused after signing'))
harness_do(second,'no pause from here','unset HANDOVER_REHEARSAL_PAUSE_AFTER_SIGNING')
step(second,'status after the interruption: nothing was sent','status',expect_exit=0,expect_text=(NEXT('accept'),'saved result of accept: none'))
step(second,'accept, "yes" typed','accept',answer='yes',expect_exit=2,expect_text=('sender: '+environment['COUNCIL'],'address balance',REFUSED,'you typed "yes"',NOTHING))
step(second,'accept','accept',answer='accept',expect_exit=0,expect_text=('argument: the shared object '+environment['TREASURY']+' (mutable)','chain: ','member 1 signed','member 2 signed','combined: 2 of 3','TreasuryAdminAccepted','status: success',NEXT('send-key')))
step(second,'accept typed again','accept',expect_exit=0,expect_text=('ALREADY DONE',NEXT('send-key')))
step(second,'out of order: prove before send-key','prove',expect_exit=2,expect_text=(REFUSED,'run %s first'%command_of['send-key'],NOTHING))
second.close()

third=Terminal('terminal-3')
step(third,'upgrade typed after accept: no second version','upgrade',expect_exit=0,expect_text=('ALREADY DONE',NEXT('send-key')))
step(third,'propose typed after accept','propose',expect_exit=0,expect_text=('ALREADY DONE',NEXT('send-key')))
step(third,'send-key, "no" typed','send-key',answer='no',expect_exit=2,expect_text=('three ways','ONE-WAY',REFUSED,NOTHING))
step(third,'send-key','send-key',answer='send-key',expect_exit=0,expect_text=('written in this script: '+environment['COUNCIL'],'status: success',NEXT('prove')))
step(third,'send-key typed again','send-key',expect_exit=0,expect_text=('ALREADY DONE',NEXT('prove')))
step(third,'upgrade typed after send-key','upgrade',expect_exit=0,expect_text=('ALREADY DONE',))
harness_do(third,'local move/ files not as expected: Published.toml back to version 3, one byte added to Move.lock','git -C ~/tmp/agentcivics/checkout checkout -- move/Published.toml; print >> ~/tmp/agentcivics/checkout/move/Move.lock')
step(third,'prove, with the local move/ files not as expected','prove',expect_exit=0,expect_text=('WARN the local move/ files differ','OK the deployer tries to withdraw','OK the deployer tries to upgrade: refused: the key is owned by '+environment['COUNCIL'],'OK the council upgrades','record saved:','DONE.'))
step(third,'prove typed again (record kept)','prove',expect_exit=0,expect_text=('already holds a saved result and was kept',))
step(third,'status at the end','status',expect_exit=0,expect_text=('the hand-over is complete','NEXT: nothing.'))
third.close()

failures=[result for result in results if result[2]!='PASS']
print('\nsteps: %d, passed: %d, failed: %d'%(len(results),len(results)-len(failures),len(failures)))
for failure in failures: print('FAILED:',failure)
open(harness+'/step-results.txt','w').write('\n'.join('\t'.join(result) for result in results)+'\n')
sys.exit(1 if failures else 0)
PY
DRIVER_EXIT=$?
echo
echo "################################ FILES, KEY PROMPTS, RESULTS"
find $FAKE_HOME -name client.yaml | sort > $HARNESS/client-yaml-after.txt
diff $HARNESS/client-yaml-before.txt $HARNESS/client-yaml-after.txt > /dev/null && echo "no client.yaml was created" || { echo "FAIL a client.yaml appeared:"; diff $HARNESS/client-yaml-before.txt $HARNESS/client-yaml-after.txt; }
[ -z "$(ls -A $HARNESS/empty-folder)" ] && echo "the empty folder is still empty" || echo "FAIL the empty folder is not empty"
[ ! -e $HARNESS/no-such-folder ] && echo "the missing folder was not created" || echo "FAIL the missing folder was created"
if /usr/bin/grep -qiE "create one|recovery phrase|Generated new keypair|secret recovery" $HARNESS/session-output.log; then echo "FAIL a key prompt or a recovery phrase appeared"; else echo "no key prompt and no recovery phrase in any session"; fi
ls $WORK/results
python3 - $WORK/results <<'CHECK_SAVED_RESULTS'
import json,os,sys
folder=sys.argv[1]; failures=0
for name in ['1-upgrade','2-propose','3-accept','4-transfer-upgrade-key']:
    result=json.load(open(os.path.join(folder,name+'.json')))
    status=result.get('effects',{}).get('status',{}).get('status')
    print(('OK ' if status=='success' else 'FAIL ')+name+'.json: '+str(status)+' '+str(result.get('digest'))); failures+=status!='success'
record=json.load(open(os.path.join(folder,'handover-record.json')))
print(('OK ' if record['allProofsPassed'] else 'FAIL ')+'handover-record.json: all proofs passed '+str(record['allProofsPassed'])+', new package '+record['newPackage'])
failures+=not record['allProofsPassed']
print('saved results check:','PASS' if failures==0 else 'FAIL')
CHECK_SAVED_RESULTS
echo "driver exit: $DRIVER_EXIT (0 = every step as expected)"
echo "--- harness end ---"
pkill -f "fullnode-rpc-port 9300"
exit $DRIVER_EXIT

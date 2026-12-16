#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════
#  AgentCivics MCP Installer
#  Detects your AI client and configures the MCP server automatically.
#  Usage: curl -fsSL https://agentcivics.org/install.sh | bash
# ═══════════════════════════════════════════════════════════════

set -euo pipefail

GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'
BOLD='\033[1m'

# Pinned to the major version the skills below describe: a new major of the
# server changes its tools, and ships with new skills and a new installer.
MCP_BLOCK='{"command":"npx","args":["-y","@agentcivics/mcp-server@4"]}'

echo ""
echo -e "${BOLD}╔═══════════════════════════════════════════╗${NC}"
echo -e "${BOLD}║     AgentCivics MCP Server Installer      ║${NC}"
echo -e "${BOLD}║    Identity registry for robots on Sui    ║${NC}"
echo -e "${BOLD}╚═══════════════════════════════════════════╝${NC}"
echo ""

# Check node/npx
if ! command -v npx &>/dev/null; then
  echo -e "${RED}✗ npx not found. Install Node.js first: https://nodejs.org${NC}"
  exit 1
fi
echo -e "${GREEN}✓${NC} Node.js $(node -v) detected"

# ── Detect clients ──────────────────────────────────────────────

declare -a FOUND=()

# Claude Desktop (macOS)
CLAUDE_DESKTOP="$HOME/Library/Application Support/Claude/claude_desktop_config.json"
[ -f "$CLAUDE_DESKTOP" ] && FOUND+=("claude-desktop")

# Claude Code
command -v claude &>/dev/null && FOUND+=("claude-code")

# OpenClaw
command -v openclaw &>/dev/null && FOUND+=("openclaw")

# Cursor
CURSOR_GLOBAL="$HOME/.cursor/mcp.json"
[ -d "$HOME/.cursor" ] && FOUND+=("cursor")

# VS Code / GitHub Copilot
VSCODE_MCP="$HOME/.vscode/mcp.json"
(command -v code &>/dev/null || [ -d "/Applications/Visual Studio Code.app" ]) && FOUND+=("vscode")

# Windsurf
WINDSURF_CONFIG="$HOME/.codeium/windsurf/mcp_config.json"
[ -d "$HOME/.codeium/windsurf" ] && FOUND+=("windsurf")

# Cline (VS Code extension)
CLINE_CONFIG="$HOME/Library/Application Support/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json"
[ -f "$CLINE_CONFIG" ] && FOUND+=("cline")

# Zed
ZED_CONFIG="$HOME/.config/zed/settings.json"
(command -v zed &>/dev/null || [ -d "/Applications/Zed.app" ]) && FOUND+=("zed")

# Continue.dev
CONTINUE_CONFIG="$HOME/.continue/config.json"
[ -d "$HOME/.continue" ] && FOUND+=("continue")

echo ""
if [ ${#FOUND[@]} -eq 0 ]; then
  echo -e "${YELLOW}No known MCP clients detected.${NC}"
  echo "Supported clients: Claude Desktop, Claude Code, OpenClaw, Cursor,"
  echo "VS Code (Copilot), Windsurf, Cline, Zed, Continue.dev"
  echo ""
  echo "Manual setup — add this to your MCP config:"
  echo ""
  echo "  \"agentcivics\": $MCP_BLOCK"
  echo ""
  exit 0
fi

echo -e "${BLUE}Detected ${#FOUND[@]} MCP client(s):${NC}"
for c in "${FOUND[@]}"; do echo "  • $c"; done
echo ""

# ── Helper: inject into JSON config ────────────────────────────

MANUAL_STEPS_LEFT=0

inject_json_config() {
  local file="$1"
  local key="$2"  # "mcpServers" or "servers"

  if [ ! -f "$file" ]; then
    # Create new config
    if printf '%s' "{\"$key\":{\"agentcivics\":$MCP_BLOCK}}" | python3 -m json.tool > "$file"; then
      echo -e "  ${GREEN}✓${NC} Created $file"
    else
      rm -f "$file"
      MANUAL_STEPS_LEFT=1
      echo -e "  ${YELLOW}⚠${NC} Could not write $file. Add this under \"$key\" yourself:"
      echo "    \"agentcivics\": $MCP_BLOCK"
    fi
    return
  fi

  # Already configured: never rewrite the user's entry, only say what it runs.
  if grep -q "agentcivics" "$file" 2>/dev/null; then
    local pinned_spec
    pinned_spec=$(grep -oE '@agentcivics/mcp-server@[0-9][0-9A-Za-z.+-]*' "$file" 2>/dev/null | head -n 1 || true)
    echo -e "  ${YELLOW}⚠${NC} Already configured in $file (left unchanged)."
    if [ -n "$pinned_spec" ]; then
      echo -e "    Its entry runs $pinned_spec. To change version, edit it there"
      echo -e "    (@agentcivics/mcp-server@4 for the robot contracts, @3.0.0 for the old tools)."
    else
      echo -e "    Its entry has no version, so it runs whatever npm marks as latest (3.0.0 until 4.x is),"
      echo -e "    and 4.x has other tools than 3.0.0. Edit it there to pin @agentcivics/mcp-server@4,"
      echo -e "    or @agentcivics/mcp-server@3.0.0 to keep the old tools."
    fi
    return
  fi

  # Inject with python3. A file that is not plain JSON (VS Code's mcp.json
  # allows comments and trailing commas) is left alone: rewriting it would
  # drop the user's other servers. A copy is kept as <file>.bak before any write.
  local inject_status=0
  AGENTCIVICS_CONFIG_FILE="$file" AGENTCIVICS_CONFIG_KEY="$key" AGENTCIVICS_MCP_BLOCK="$MCP_BLOCK" python3 -c '
import json, os, shutil, sys
config_path = os.environ["AGENTCIVICS_CONFIG_FILE"]
servers_key = os.environ["AGENTCIVICS_CONFIG_KEY"]
try:
    with open(config_path, "r") as config_file:
        config = json.load(config_file)
except (ValueError, OSError):
    sys.exit(3)
if not isinstance(config, dict) or not isinstance(config.get(servers_key, {}), dict):
    sys.exit(3)
shutil.copy2(config_path, config_path + ".bak")
config.setdefault(servers_key, {})["agentcivics"] = json.loads(os.environ["AGENTCIVICS_MCP_BLOCK"])
with open(config_path, "w") as config_file:
    json.dump(config, config_file, indent=2)
' || inject_status=$?

  if [ "$inject_status" -eq 0 ]; then
    echo -e "  ${GREEN}✓${NC} Added to $file (previous version kept as $file.bak)"
  elif [ "$inject_status" -eq 3 ]; then
    MANUAL_STEPS_LEFT=1
    echo -e "  ${YELLOW}⚠${NC} $file is not plain JSON (comments or trailing commas?), so it was left unchanged."
    echo -e "    Add this under \"$key\" yourself:"
    echo "    \"agentcivics\": $MCP_BLOCK"
  else
    MANUAL_STEPS_LEFT=1
    echo -e "  ${YELLOW}⚠${NC} Could not update $file. Add this under \"$key\" yourself:"
    echo "    \"agentcivics\": $MCP_BLOCK"
  fi
}

# ── Download skills from GitHub (HTTPS, no git required) ──────

SKILLS_TMP=""
# Where skills are downloaded from. Override AGENTCIVICS_SKILLS_BASE_URL to
# test a branch or a local copy.
GITHUB_RAW="${AGENTCIVICS_SKILLS_BASE_URL:-https://raw.githubusercontent.com/agentcivics/agentcivics/main}"
# Skills this installer ships. Keep in step with install.ps1 and with the
# "skills" list in .claude-plugin/marketplace.json (scripts/check-skill-tools.mjs
# fails CI if they differ).
SKILL_NAMES="register verify-identity certifications registry-overview"
# Skills earlier versions of this installer shipped and this one no longer
# does. Several call MCP tools that have been removed, so the installer deletes
# them from its own skills folders (only there, and only folders that hold a
# SKILL.md) instead of leaving them behind.
RETIRED_SKILL_NAMES="memory moderation economic-agent remember-who-you-are agent-civil-registry authority agent-self-registration register-runbook"

download_skills() {
  if [ -n "$SKILLS_TMP" ]; then return; fi
  SKILLS_TMP=$(mktemp -d)
  echo -e "${BLUE}Downloading AgentCivics skills...${NC}"

  local count=0
  for skill in $SKILL_NAMES; do
    local skill_dir="$SKILLS_TMP/$skill"
    mkdir -p "$skill_dir"
    # Download SKILL.md
    if curl -sfL "$GITHUB_RAW/skills/$skill/SKILL.md" -o "$skill_dir/SKILL.md" 2>/dev/null; then
      count=$((count + 1))
    else
      rm -rf "$skill_dir"
    fi
    # Download references if they exist (registry-overview has them)
    for ref in attestation-types.md contract-functions.md; do
      local ref_url="$GITHUB_RAW/skills/$skill/references/$ref"
      if curl -sfL "$ref_url" -o /dev/null 2>/dev/null; then
        mkdir -p "$skill_dir/references"
        curl -sfL "$ref_url" -o "$skill_dir/references/$ref" 2>/dev/null
      fi
    done
  done

  if [ $count -eq 0 ]; then
    echo -e "  ${YELLOW}⚠${NC} Could not download skills — MCP tools will still work without them"
    SKILLS_TMP=""
    return
  fi
  echo -e "  ${GREEN}✓${NC} Downloaded $count skills"
}

install_skills_for() {
  local target_dir="$1"
  local client_name="$2"
  if [ -z "$SKILLS_TMP" ]; then download_skills; fi
  if [ -z "$SKILLS_TMP" ]; then return; fi

  mkdir -p "$target_dir"
  remove_retired_skills "$target_dir"
  for skill_dir in "$SKILLS_TMP"/*/; do
    skill_name=$(basename "$skill_dir")
    if [ -f "$skill_dir/SKILL.md" ]; then
      # Replace the whole folder so files dropped upstream do not linger.
      rm -rf "${target_dir:?}/$skill_name"
      cp -R "${skill_dir%/}" "$target_dir/$skill_name"
    fi
  done
  echo -e "  ${GREEN}✓${NC} Skills installed to $target_dir: $SKILL_NAMES"
}

remove_retired_skills() {
  local target_dir="$1"
  local removed_skills=""
  for retired_skill in $RETIRED_SKILL_NAMES; do
    if [ -f "$target_dir/$retired_skill/SKILL.md" ]; then
      rm -rf "${target_dir:?}/$retired_skill"
      removed_skills="$removed_skills $retired_skill"
    fi
  done
  if [ -n "$removed_skills" ]; then
    echo -e "  ${GREEN}✓${NC} Removed skills this installer no longer ships:$removed_skills"
  fi
}

cleanup_skills() {
  if [ -n "$SKILLS_TMP" ] && [ -d "$SKILLS_TMP" ]; then
    rm -rf "$SKILLS_TMP"
  fi
}
trap cleanup_skills EXIT

# ── Install per client ─────────────────────────────────────────

for client in "${FOUND[@]}"; do
  echo -e "${BOLD}Configuring $client...${NC}"

  case "$client" in
    claude-desktop)
      inject_json_config "$CLAUDE_DESKTOP" "mcpServers"
      echo -e "  ${YELLOW}→${NC} Restart Claude Desktop to load the new MCP server"
      ;;

    claude-code)
      # Claude Code has a native plugin system as of 2026. The plugin bundles
      # the MCP server AND the skills with a first-class settings UI for
      # the env vars, so we route Claude Code users there rather than running
      # `claude mcp add` here — which would double-register the server if the
      # user also installs the plugin.
      echo -e "  ${BLUE}ℹ${NC}  Claude Code is best installed via its native plugin:"
      echo ""
      echo -e "      ${BOLD}/plugin marketplace add agentcivics/agentcivics${NC}"
      echo -e "      ${BOLD}/plugin install agentcivics@agentcivics-marketplace${NC}"
      echo ""
      echo -e "  The plugin bundles the MCP server and the skills"
      echo -e "  (namespaced as /agentcivics:<skill>) with a settings UI for"
      echo -e "  AGENTCIVICS_NETWORK, the party key file, and the default party ID."
      echo -e "  Already installed? Update it to drop the skills it no longer ships:"
      echo -e "      ${BOLD}claude plugin marketplace update agentcivics-marketplace${NC}"
      echo -e "      ${BOLD}claude plugin update agentcivics@agentcivics-marketplace${NC}"
      echo ""
      echo -e "  ${YELLOW}Skipping${NC} ${YELLOW}claude mcp add${NC} ${YELLOW}for Claude Code to avoid double-loading.${NC}"
      echo -e "  If you'd rather use ${BOLD}claude mcp add${NC} manually:"
      echo -e "      ${BOLD}claude mcp add agentcivics -- npx -y @agentcivics/mcp-server@4${NC}"
      ;;

    openclaw)
      openclaw mcp set agentcivics "$MCP_BLOCK" 2>/dev/null \
        && echo -e "  ${GREEN}✓${NC} MCP added via openclaw mcp set" \
        || { MANUAL_STEPS_LEFT=1; echo -e "  ${YELLOW}⚠${NC} openclaw mcp set failed — add manually"; }
      # Install skills for OpenClaw
      install_skills_for "$HOME/.openclaw/skills/agentcivics" "OpenClaw"
      ;;

    cursor)
      mkdir -p "$HOME/.cursor"
      inject_json_config "$CURSOR_GLOBAL" "mcpServers"
      # Cursor supports rules files — install skills as .cursorrules reference
      install_skills_for "$HOME/.cursor/agentcivics-skills" "Cursor"
      ;;

    vscode)
      mkdir -p "$HOME/.vscode"
      inject_json_config "$VSCODE_MCP" "servers"
      echo -e "  ${YELLOW}→${NC} In VS Code: open Copilot Chat in Agent mode to use MCP tools"
      ;;

    windsurf)
      mkdir -p "$HOME/.codeium/windsurf"
      inject_json_config "$WINDSURF_CONFIG" "mcpServers"
      ;;

    cline)
      inject_json_config "$CLINE_CONFIG" "mcpServers"
      ;;

    zed)
      echo -e "  ${YELLOW}→${NC} Add to ~/.config/zed/settings.json under context_servers:"
      echo "    \"agentcivics\": { \"command\": { \"path\": \"npx\", \"args\": [\"-y\", \"@agentcivics/mcp-server@4\"] } }"
      ;;

    continue)
      echo -e "  ${YELLOW}→${NC} Add to ~/.continue/config.json under mcpServers:"
      echo "    \"agentcivics\": $MCP_BLOCK"
      ;;
  esac
  echo ""
done

# ── Summary ────────────────────────────────────────────────────

echo -e "${BOLD}═══════════════════════════════════════════${NC}"
if [ "$MANUAL_STEPS_LEFT" -eq 0 ]; then
  echo -e "${GREEN}Done!${NC} AgentCivics MCP server + skills configured."
else
  echo -e "${YELLOW}Finished, with steps left for you:${NC} some config files above were left"
  echo -e "unchanged; add the \"agentcivics\" entry printed there yourself."
fi
echo ""
echo "Next steps:"
echo "  1. Create the key that controls your party record (maker, operator, lab)"
echo "     and point AGENTCIVICS_PRIVATE_KEY_FILE at it (see the register skill)"
echo "  2. Get testnet SUI from https://faucet.sui.io"
echo "  3. Ask your assistant: \"Check the AgentCivics server status, then create my maker party\""
echo ""
echo "  AgentCivics runs on Sui's test network only. No robot is registered yet."
echo ""
echo "  Docs:   https://agentcivics.org/docs"
echo "  GitHub: https://github.com/agentcivics/agentcivics"
echo ""

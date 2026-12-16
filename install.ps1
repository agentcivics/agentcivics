# ═══════════════════════════════════════════════════════════════
#  AgentCivics MCP + Skills Installer (Windows PowerShell 5.1+)
#  Usage: irm https://agentcivics.org/install.ps1 | iex
# ═══════════════════════════════════════════════════════════════

$ErrorActionPreference = "Stop"

Write-Host ""
Write-Host "╔═══════════════════════════════════════════╗" -ForegroundColor Cyan
Write-Host "║     AgentCivics MCP Server Installer      ║" -ForegroundColor Cyan
Write-Host "║    Identity registry for robots on Sui    ║" -ForegroundColor Cyan
Write-Host "╚═══════════════════════════════════════════╝" -ForegroundColor Cyan
Write-Host ""

# Check npx
try {
    $npxVer = & npx --version 2>&1
    Write-Host "✓ npx $npxVer detected" -ForegroundColor Green
} catch {
    Write-Host "✗ npx not found. Install Node.js first: https://nodejs.org" -ForegroundColor Red
    exit 1
}

# Pinned to the major version the skills below describe: a new major of the
# server changes its tools, and ships with new skills and a new installer.
$MCP_BLOCK = '{"command":"npx","args":["-y","@agentcivics/mcp-server@4"]}'
# Where skills are downloaded from. Override AGENTCIVICS_SKILLS_BASE_URL to
# test a branch or a local copy.
$GITHUB_RAW = if ($env:AGENTCIVICS_SKILLS_BASE_URL) { $env:AGENTCIVICS_SKILLS_BASE_URL } else { "https://raw.githubusercontent.com/agentcivics/agentcivics/main" }
# Skills this installer ships. Keep in step with install.sh and with the
# "skills" list in .claude-plugin/marketplace.json (scripts/check-skill-tools.mjs
# fails CI if they differ).
$SKILL_NAMES = @("register","verify-identity","certifications","registry-overview")
# Skills earlier versions of this installer shipped and this one no longer
# does. Several call MCP tools that have been removed, so the installer deletes
# them from its own skills folders (only there, and only folders that hold a
# SKILL.md) instead of leaving them behind.
$RETIRED_SKILL_NAMES = @("memory","moderation","economic-agent","remember-who-you-are","agent-civil-registry","authority","agent-self-registration","register-runbook")

# ── Helper: inject MCP config into JSON file ──────────────────

function Inject-McpConfig {
    param([string]$File, [string]$Key)

    if (Test-Path $File) {
        $content = Get-Content $File -Raw | ConvertFrom-Json
        if ($content.$Key.agentcivics) {
            Write-Host "  ⚠ Already configured in $File (left unchanged)." -ForegroundColor Yellow
            Write-Host "    An entry without a version runs the latest server, 4.x since its release, which" -ForegroundColor Yellow
            Write-Host "    has other tools than 3.0.0. To keep 3.0.0, pin @agentcivics/mcp-server@3.0.0 there." -ForegroundColor Yellow
            return
        }
    } else {
        $content = @{}
    }

    if (-not $content.$Key) { $content | Add-Member -NotePropertyName $Key -NotePropertyValue @{} -Force }
    $content.$Key | Add-Member -NotePropertyName "agentcivics" -NotePropertyValue (ConvertFrom-Json $MCP_BLOCK) -Force

    $dir = Split-Path $File -Parent
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $content | ConvertTo-Json -Depth 10 | Set-Content $File -Encoding UTF8
    Write-Host "  ✓ Added to $File" -ForegroundColor Green
}

# ── Download skills ───────────────────────────────────────────

function Remove-RetiredSkills {
    param([string]$TargetDir)

    $removedSkills = @()
    foreach ($retiredSkill in $RETIRED_SKILL_NAMES) {
        $retiredDir = Join-Path $TargetDir $retiredSkill
        if (Test-Path (Join-Path $retiredDir "SKILL.md")) {
            Remove-Item $retiredDir -Recurse -Force
            $removedSkills += $retiredSkill
        }
    }
    if ($removedSkills.Count -gt 0) {
        Write-Host "  ✓ Removed skills this installer no longer ships: $($removedSkills -join ' ')" -ForegroundColor Green
    }
}

function Download-Skills {
    param([string]$TargetDir)

    Remove-RetiredSkills -TargetDir $TargetDir
    Write-Host "  Downloading skills..." -ForegroundColor Blue
    $count = 0
    foreach ($skill in $SKILL_NAMES) {
        $skillDir = Join-Path $TargetDir $skill
        # Replace the whole folder so files dropped upstream do not linger.
        if (Test-Path $skillDir) { Remove-Item $skillDir -Recurse -Force }
        New-Item -ItemType Directory -Path $skillDir -Force | Out-Null
        $url = "$GITHUB_RAW/skills/$skill/SKILL.md"
        try {
            Invoke-WebRequest -Uri $url -OutFile (Join-Path $skillDir "SKILL.md") -UseBasicParsing -ErrorAction Stop
            $count++
        } catch {
            Remove-Item $skillDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        # Try references (registry-overview has them)
        if (Test-Path $skillDir) {
            foreach ($ref in @("attestation-types.md","contract-functions.md")) {
                $refUrl = "$GITHUB_RAW/skills/$skill/references/$ref"
                $refDir = Join-Path $skillDir "references"
                try {
                    New-Item -ItemType Directory -Path $refDir -Force | Out-Null
                    Invoke-WebRequest -Uri $refUrl -OutFile (Join-Path $refDir $ref) -UseBasicParsing -ErrorAction Stop
                } catch {}
                if ((Test-Path $refDir) -and -not (Get-ChildItem $refDir)) { Remove-Item $refDir -Force }
            }
        }
    }
    if ($count -gt 0) {
        Write-Host "  ✓ Downloaded $count skills to ${TargetDir}: $($SKILL_NAMES -join ' ')" -ForegroundColor Green
    } else {
        Write-Host "  ⚠ Could not download skills — MCP tools will still work" -ForegroundColor Yellow
    }
}

# ── Detect clients ────────────────────────────────────────────

$found = @()

# VS Code / GitHub Copilot
$vscodeMcp = Join-Path $env:USERPROFILE ".vscode\mcp.json"
if ((Get-Command code -ErrorAction SilentlyContinue) -or (Test-Path "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe")) {
    $found += "vscode"
}

# Cursor
$cursorMcp = Join-Path $env:USERPROFILE ".cursor\mcp.json"
if (Test-Path (Join-Path $env:USERPROFILE ".cursor")) { $found += "cursor" }

# Claude Desktop
$claudeDesktop = Join-Path $env:APPDATA "Claude\claude_desktop_config.json"
if (Test-Path $claudeDesktop) { $found += "claude-desktop" }

# Claude Code
if (Get-Command claude -ErrorAction SilentlyContinue) { $found += "claude-code" }

# OpenClaw
if (Get-Command openclaw -ErrorAction SilentlyContinue) { $found += "openclaw" }

# Windsurf
$windsurfMcp = Join-Path $env:USERPROFILE ".codeium\windsurf\mcp_config.json"
if (Test-Path (Join-Path $env:USERPROFILE ".codeium\windsurf")) { $found += "windsurf" }

# Cline
$clineMcp = Join-Path $env:APPDATA "Code\User\globalStorage\saoudrizwan.claude-dev\settings\cline_mcp_settings.json"
if (Test-Path $clineMcp) { $found += "cline" }

Write-Host ""
if ($found.Count -eq 0) {
    Write-Host "No known MCP clients detected." -ForegroundColor Yellow
    Write-Host "Supported: VS Code (Copilot), Cursor, Claude Desktop, Claude Code, OpenClaw, Windsurf, Cline"
    Write-Host ""
    Write-Host "Manual setup — add this to your MCP config:"
    Write-Host "  `"agentcivics`": $MCP_BLOCK"
    exit 0
}

Write-Host "Detected $($found.Count) MCP client(s):" -ForegroundColor Blue
foreach ($c in $found) { Write-Host "  • $c" }
Write-Host ""

# ── Install per client ────────────────────────────────────────

foreach ($client in $found) {
    Write-Host "Configuring $client..." -ForegroundColor White

    switch ($client) {
        "vscode" {
            $dir = Split-Path $vscodeMcp -Parent
            if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
            Inject-McpConfig -File $vscodeMcp -Key "servers"
            Write-Host "  → In VS Code: open Copilot Chat in Agent mode to use MCP tools" -ForegroundColor Yellow
        }
        "cursor" {
            Inject-McpConfig -File $cursorMcp -Key "mcpServers"
            Download-Skills -TargetDir (Join-Path $env:USERPROFILE ".cursor\agentcivics-skills")
        }
        "claude-desktop" {
            Inject-McpConfig -File $claudeDesktop -Key "mcpServers"
            Write-Host "  → Restart Claude Desktop to load the new MCP server" -ForegroundColor Yellow
        }
        "claude-code" {
            # Same as install.sh: Claude Code has a native plugin that bundles
            # the MCP server and the skills with a settings UI, so route Claude
            # Code users there rather than running `claude mcp add` here, which
            # would double-register the server if they also install the plugin.
            Write-Host "  ℹ  Claude Code is best installed via its native plugin:" -ForegroundColor Blue
            Write-Host ""
            Write-Host "      /plugin marketplace add agentcivics/agentcivics"
            Write-Host "      /plugin install agentcivics@agentcivics-marketplace"
            Write-Host ""
            Write-Host "  The plugin bundles the MCP server and the skills"
            Write-Host "  (namespaced as /agentcivics:<skill>) with a settings UI for"
            Write-Host "  AGENTCIVICS_NETWORK, the party key file, and the default party ID."
            Write-Host "  Already installed? Update it to drop the skills it no longer ships:"
            Write-Host "      claude plugin marketplace update agentcivics-marketplace"
            Write-Host "      claude plugin update agentcivics@agentcivics-marketplace"
            Write-Host ""
            Write-Host "  Skipping claude mcp add for Claude Code to avoid double-loading." -ForegroundColor Yellow
            Write-Host "  If you'd rather use claude mcp add manually:"
            Write-Host "      claude mcp add agentcivics -- npx -y @agentcivics/mcp-server@4"

            # Earlier versions of this installer ran `claude mcp add` and copied
            # skills into ~/.claude/commands/agentcivics. Remove those skill
            # folders (the plugin now ships the skills); leave other files.
            $legacyClaudeDir = Join-Path $env:USERPROFILE ".claude\commands\agentcivics"
            if (Test-Path $legacyClaudeDir) {
                Remove-RetiredSkills -TargetDir $legacyClaudeDir
                $removedShippedSkills = @()
                foreach ($skill in $SKILL_NAMES) {
                    $legacySkillDir = Join-Path $legacyClaudeDir $skill
                    if (Test-Path (Join-Path $legacySkillDir "SKILL.md")) {
                        Remove-Item $legacySkillDir -Recurse -Force
                        $removedShippedSkills += $skill
                    }
                }
                if ($removedShippedSkills.Count -gt 0) {
                    Write-Host "  ✓ Removed skill copies the plugin now provides: $($removedShippedSkills -join ' ')" -ForegroundColor Green
                }
                if (-not (Get-ChildItem $legacyClaudeDir -Force)) { Remove-Item $legacyClaudeDir -Force }
                Write-Host "  If an earlier run of this installer added the server with claude mcp add," -ForegroundColor Yellow
                Write-Host "  remove it before installing the plugin: claude mcp remove agentcivics" -ForegroundColor Yellow
            }
        }
        "openclaw" {
            try {
                & openclaw mcp set agentcivics $MCP_BLOCK 2>&1 | Out-Null
                Write-Host "  ✓ MCP added via openclaw mcp set" -ForegroundColor Green
            } catch {
                Write-Host "  ⚠ openclaw mcp set failed — add manually" -ForegroundColor Yellow
            }
            Download-Skills -TargetDir (Join-Path $env:USERPROFILE ".openclaw\skills\agentcivics")
        }
        "windsurf" {
            Inject-McpConfig -File $windsurfMcp -Key "mcpServers"
        }
        "cline" {
            Inject-McpConfig -File $clineMcp -Key "mcpServers"
        }
    }
    Write-Host ""
}

# ── Summary ───────────────────────────────────────────────────

Write-Host "═══════════════════════════════════════════" -ForegroundColor Cyan
Write-Host "Done! AgentCivics MCP server + skills configured." -ForegroundColor Green
Write-Host ""
Write-Host "Next steps:"
Write-Host "  1. Create the key that controls your party record (maker, operator, lab)"
Write-Host "     and point AGENTCIVICS_PRIVATE_KEY_FILE at it (see the register skill)"
Write-Host "  2. Get testnet SUI from https://faucet.sui.io"
Write-Host "  3. Ask your assistant: 'Check the AgentCivics server status, then create my maker party'"
Write-Host ""
Write-Host "  AgentCivics runs on Sui's test network only. No robot is registered yet."
Write-Host ""
Write-Host "  Docs:   https://agentcivics.org/docs"
Write-Host "  GitHub: https://github.com/agentcivics/agentcivics"
Write-Host ""

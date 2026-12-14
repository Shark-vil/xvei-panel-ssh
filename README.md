# XVEI Panel SSH

A local Electron client for managing installed proxy/VPN services over SSH. No server agent or XVEI installation is required for the panel itself.

[XVEI installer](https://github.com/Shark-vil/xvei-panel-ssh/releases) facilitates the setup of Xray and associated services on a Linux VPS. The panel integrates with existing XVEI installations to manage remote connections over SSH.

## Screenshots

| Server Overview | Xray Config Editor |
| :--- | :--- |
| ![Overview](docs/screenshots/overview.png) | ![Xray](docs/screenshots/xray.png) |

| XVEI Management |
| :--- |
| ![XVEI](docs/screenshots/xvei.png) |

## Download

Prebuilt packages for Windows x64, Linux x64, and macOS (Intel / Apple Silicon) are available on each [GitHub Release](https://github.com/Shark-vil/xvei-panel-ssh/releases). The Windows build is unsigned; the macOS build uses a local ad-hoc signature without notarization.

## Usage Overview

1.  **Server Connection:** Add a server via IP/hostname. Configure authentication using a password or OpenSSH/PuTTY key file.
2.  **Security:** Verify the SSH host key fingerprint with the server administrator. Select multiple profiles for parallel connections.
3.  **Configuration Management:** Select a service to view and apply changes. Before applying, review the configuration diff. Disconnected tabs maintain configuration drafts and pending UFW changes until closed.
4.  **Profile Storage:** Profiles are encrypted by the OS. Authentication details (passwords, keys) are stored per profile.
5.  **Config Application:** Applying a configuration triggers a check for file modification. A backup is created before replacement, preserving file permissions. If the service fails after restart, the previous configuration is restored.

## Supported Services

| Service | Configuration and Management Details |
| :--- | :--- |
| Xray | Managed via `xray.service`. Supports VLESS, VMess, and Trojan. Configuration involves defining inbounds, users, outbounds, and routing via JSON/JSON5 or YAML files. |
| XDNS | Managed via `xdns.service`, `xray-xdns.service`, or standalone containers. Delegation checks require the `dig` utility on the server. |
| Hysteria 2 | Managed via common systemd service names (e.g., `hysteria-server.service`) using YAML configuration files. |
| NaïveProxy | Supported services include `naiveproxy`, `naive`, and `caddy-naive`. Supports JSON and Caddyfile formats. |
| Turnable | Managed via `turnable.service` with a JSON configuration file. |

The panel identifies editable configurations, read-only views, and services with logs only. Use **Installation / XVEI** to manage service installation, configuration, and removal.

## SSH Terminal Guide

*   **Paste:** Use `Ctrl+V`, `Ctrl+Shift+V`, `Shift+Insert`, or `⌘V` (macOS). Trailing newlines are trimmed.
*   **Copy:** Use `Ctrl+C` (selection or interrupt), `Ctrl+Shift+C`, or `Ctrl+Insert`.
*   **Control:** `Ctrl+Shift+A` selects all terminal output; `Ctrl+A` moves to the shell line start.

## XVEI Integration and Updates

*   **Protocol Setup:** For VLESS over TCP with REALITY and Vision, select the corresponding option in XVEI. Managed creation requires `vless-tcp-reality` support in the server's XVEI installation.
*   **Networking:** To open ports, explicitly opt-in for each operation, as changes run via XVEI's commands.
*   **VPN Management:** If XVEI supports the `vpn` command, the tab manages AmneziaWG and WireGuard over WSS (including client creation and profile export). The panel detects registered `wg-quick@…` and `awg-quick@…` services for standalone installs.
*   **Egress:** XVEI-managed VPN containers (WARP, Tor) appear in the server overview, allowing selection of direct, SOCKS5, WARP, or Tor egress.
*   **Maintenance:** Use **Update XVEI** to update the installation script or **Apply / restore services** to retry settings after an interruption.

## Optional AI Agent

The AI agent integration allows for request submission to an external model.

*   **Functionality:** In the SSH approval dialog, the **Explain Command** function sends the command text to the configured model for review.
*   **MCP Interaction:** Clients can use `firewall_status` and `propose_firewall_edit` to suggest UFW rules. Proposals are blocked if the SSH port is unknown or if the detected ports are restrictive.
*   **Configuration:** Enable the agent in **Settings → AI agent**. Configure the API base URL, a model supporting function calling, and an API key. Endpoints must support OpenAI-compatible Chat Completions (e.g., `https://api.openai.com/v1`).
*   **Modes:**
    *   **Read only:** Disables change proposals.
    *   **Confirm every tool:** Requires explicit one-time approval for every tool call.
    *   **Confirm changes:** Allows tools to gather information and prepare proposals, requiring final confirmation before application.
*   **Data Sharing:** Enabling the agent allows sharing configs, logs, and SSH output with the model.

## Build and Test

Requires Node.js 24.

```sh
npm ci
npm start          # Run from sources
npm run dist       # Package for release
```

```sh
npm test
npm run build
docker run --rm --network none -v "$PWD:/source:ro" debian:bookworm-slim sh /source/test/transaction.sh
```

The last command verifies apply, conflict, backup and rollback in an isolated container with a test service.

### Release Preparation

1.  Update the version in `package.json`.
2.  Run the GitHub Actions workflow: **Actions → Build desktop packages → Run workflow**.
3.  Use the build run ID: **Actions → Draft release from build → Run workflow**.

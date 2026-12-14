# XVEI Panel SSH

A local Electron client for managing installed proxy/VPN services over SSH. No server agent and no XVEI installation required.

[XVEI installer](https://github.com/Shark-vil/xvei-xray-easy-install-script) sets up Xray and companion proxy/VPN services on a Linux VPS. With XVEI installed, the panel adds a tab for managing XVEI connections over SSH.

## Screenshots

The screenshots use an isolated SSH server with sample service responses.

| Server overview | Xray config editor |
| --- | --- |
| ![Overview](docs/screenshots/overview.png) | ![Xray](docs/screenshots/xray.png) |

| XVEI management |
| --- |
| ![XVEI](docs/screenshots/xvei.png) |

## Download

Prebuilt packages for Windows x64, Linux x64 and macOS (Intel / Apple Silicon) are attached to each [GitHub Release](https://github.com/Shark-vil/xvei-panel-ssh/releases). The Windows build is unsigned; the macOS build uses a local ad-hoc signature without notarization.

## Usage

1. Add a server by IP or hostname. Choose a password or an OpenSSH/PuTTY PPK v2/v3 key file.
2. Choose direct `root` login or a normal user with `sudo`. With `NOPASSWD`, leave the sudo password empty.
3. Verify the first SSH host key fingerprint with the server administrator. Select multiple profiles for parallel connections. Use `Ctrl+K` or `⌘K` outside text fields to search by name, address, login or port. Press Enter to open a single match.
4. Filter services by state, open a service and review the diff before applying changes. A disconnected tab keeps configuration drafts and pending UFW changes until closed. If the service disappears or its file changes location, copy the read-only draft before discarding it.

**Кратко.** Для первого входа укажите адрес сервера, логин и пароль или файл ключа. Сверьте отпечаток SSH с данными администратора. Вне полей ввода `Ctrl+K` или `⌘K` открывает поиск по имени, адресу, логину и порту. Enter открывает единственное совпадение. При разрыве связи вкладка сохраняет черновики конфигураций и изменения UFW до закрытия. Если служба исчезла или путь изменился, скопируйте черновик перед сбросом. Открытие портов через XVEI требует отдельного выбора.

Saved profiles are encrypted by the OS. If the protected storage is unavailable, profiles live in memory only until exit. Password, key passphrase and sudo password are stored per profile at the user's discretion. Key files are read from the path given in the profile.

Applying a config: the panel checks the file was not changed since reading, creates a backup next to the config in a private directory, and replaces the file preserving permissions. If the service fails its check after restart, the previous config is restored and the service restarted. A stopped service keeps the new config without starting.

## Supported services

| Service | Configuration and management |
| --- | --- |
| Xray | `xray.service` with a single JSON/JSON5 or YAML file. Forms for inbounds, users, outbounds and routing. VLESS, VMess and Trojan for basic inbounds and client links. |
| XDNS | `xdns.service`, `xray-xdns.service`, or a standalone `xdns`/`xray-xdns` container with explicit Xray launch and one mounted config. Delegation checks need `dig` on the server. |
| Hysteria 2 | Common systemd service names, including `hysteria-server.service`, with a YAML file. |
| NaïveProxy | `naiveproxy`, `naive`, `caddy-naive` services or Caddy with a detected forward proxy config. JSON and Caddyfile supported. |
| Turnable | `turnable.service` with a JSON file. |

The panel looks for a single absolute config path in the launch arguments. The overview identifies editable configurations, read-only views and services with logs only. Use **Installation / XVEI** to manage installation, routing and removal of XVEI services.

The panel polls visible service states every five seconds and checks the state before and after each control action. Use **Users and rules** for Xray users. Connection exports support local QR generation, PNG download and clipboard copy.

## SSH terminal

- Paste: `Ctrl+V`, `Ctrl+Shift+V`, `Shift+Insert`, or `⌘V` on macOS. Trailing newlines in the buffer are trimmed, so a single command waits for `Enter`.
- Copy: `Ctrl+C` copies the selection or interrupts the command; `Ctrl+Shift+C` and `Ctrl+Insert` copy the selection. `Ctrl+Shift+A` selects all terminal output; `Ctrl+A` goes to the shell line start.
- Right-click copies the selection or pastes the buffer; `Shift` forces the buffer action for mouse-tracking applications. Without bracketed paste support, multi-line paste is confirmed first.

## XVEI integration and updates

For VLESS over TCP with REALITY and Vision, use **REALITY + Vision** in the Xray forms or select **VLESS TCP + REALITY + Vision** in XVEI. Managed creation requires `vless-tcp-reality` in the installed server's `xvei help`. Existing XHTTP profiles keep their transport. The target site supplies the SNI. Verify the public server address in the link, particularly behind NAT. Clients can see this address. Use **Users** to export just one user's credentials on servers supporting `xvei client link`.

Settings shows the installed version and controls automatic checks for stable GitHub releases. Checks run at startup, every six hours and on focus or reconnection with a ten-minute cooldown. A manual check is also available.

The **Installation / XVEI** tab can install XVEI and its dependencies on a fresh server. Then choose a protocol and fill in its settings. TLS connections accept the domain and certificate email in the same form. Opening ports in an active firewall requires opting in for each operation. Changes run through XVEI's own commands and apply immediately, after local drafts on that server are applied or reset. Refreshing the overview re-reads open configs without unsaved edits. These setup features require an XVEI version with `init` and `add-inbound --domain --email` support.

If XVEI supports the `vpn` command, the tab also installs and manages AmneziaWG and WireGuard over WSS: port changes, client create/revoke and profile export. XVEI prepares Docker during VPN installation. For standalone installs, the panel detects registered `wg-quick@…` and `awg-quick@…` services and opens their INI configs.

XVEI-managed VPN containers, WARP and Tor appear in the server overview. On servers with the latest XVEI script, use the XVEI tab to select direct, Xray SOCKS5, WARP or Tor egress for each managed VPN. The same tab runs server monitoring, checks for updates, and can update the managed WARP container or the installed Tor package.

Use **Update XVEI** in that tab to update an older script, or **Apply / restore services** to retry saved settings after an interrupted installation. Both actions show a confirmation in the panel.

## Optional AI agent

In the SSH approval dialog, **Объяснить команду** sends the command text, including any embedded secrets, to the configured model in a separate request without tools or chat history. Approval remains pending.

В окне подтверждения SSH кнопка **Объяснить команду** отправляет текст команды, включая возможные секреты, настроенной модели отдельным запросом без инструментов и истории чата. Команда по-прежнему требует подтверждения.

Chat and MCP clients can use `firewall_status` and `propose_firewall_edit` to propose UFW rules and suggestion exclusions. Review and apply the diff in UFW. Only simple XVEI rules can be removed. Proposals are blocked for all detected SSH ports or if the active SSH port is unknown.

В чате и MCP инструменты `firewall_status` и `propose_firewall_edit` позволяют предложить правила UFW и исключения для подсказок. Проверьте и примените изменения во вкладке UFW. Удалять можно только простые правила XVEI. Предложения блокируются для всех обнаруженных портов SSH и при неизвестном порте текущего подключения.

Open **Settings → AI agent**, enable the agent, and save the API base URL, a model with function calling, and an API key if the provider requires one. The endpoint must support OpenAI-compatible Chat Completions. For example, enter `https://api.openai.com/v1` or the base URL of a local provider on `localhost`. The optional HTTP, HTTPS or SOCKS5 proxy applies only to AI API requests and accepts addresses without proxy credentials. Settings and API keys use the OS encrypted store when available.

Load models to search the provider catalog, or enter a model ID manually. For OpenRouter use `https://openrouter.ai/api/v1`. The optional [ZDR filter](https://openrouter.ai/docs/guides/features/zdr) requires an endpoint explicitly marked without safety retention. It also applies to manually entered IDs. Check account logging and plugin settings separately. Chat shows reasoning controls when the catalog reports adjustable options.

Attach up to five files (1 MiB total) with a message. The panel sends UTF-8 text inline. PDF, PNG, JPEG, GIF and WebP require compatible model and API support. Attachments go to the configured API even when automatic server data sharing is off. Later turns retain filenames and replies only.

Connect a server in the panel, open **AI agent** in the top bar and select the server. The resizable right sidebar keeps the conversation when collapsed; use its −/+ controls to adjust text size. Enter sends a message; Shift+Enter inserts a newline. Enable sharing configs, logs and SSH output in **Settings → AI agent** to let the model inspect their contents. This choice is saved and reset when editing the API address. Those files may contain credentials. Open **View proposals** to review a config diff or a prefilled XVEI form and confirm it using the panel's existing controls. Tool approvals appear inside the application; SSH command text and output are also shown in request progress.

The **Permission mode** setting applies to the chat and external MCP clients. **Read only** disables change proposals. **Confirm every tool** requires one-time approval for each tool call. **Confirm changes** lets tools collect information and prepare proposals. In both editing modes, the panel asks before applying a change and shows the target server and the diff or action. The application currently displays these controls in Russian.

Enabling the agent also starts a loopback MCP endpoint using Streamable HTTP (MCP revision `2025-11-25`). Use the URL from settings and pass the copied token in the `Authorization: Bearer …` header of your local MCP client. The address and token are generated anew when MCP restarts. The client can discover tools with `tools/list` and load the guide from `xvei-panel://guide` or the `xvei-panel-operator` prompt. Config and log reads from an external client require approval in the panel. `run_ssh_command` executes on an existing SSH connection with root/sudo only after approval showing the exact command and server, in both editing modes. Output is returned to the agent. Read-only mode blocks it; cancellation interrupts the channel but does not roll back completed commands.

## Build and test

Requires Node.js 24.

```sh
npm ci
npm start          # run from sources
npm run dist       # package for the current OS into release/
```

```sh
npm test
npm run build
docker run --rm --network none -v "$PWD:/source:ro" debian:bookworm-slim sh /source/test/transaction.sh
```

The last command verifies apply, conflict, backup and rollback in an isolated container with a test service.

### Prepare a GitHub release

1. Commit the intended version in `package.json` and open **Actions → Build desktop packages → Run workflow** on the branch you want to build. A pushed version tag also starts a package build.
2. Verify the commit and the three installer artifacts on the build run. Copy the number after `/actions/runs/` in its URL.
3. Open **Actions → Draft release from build → Run workflow** and enter that number. The workflow takes the version from the build commit and uses that commit as the target for a new tag. Review and publish the draft from **Releases** when ready.

If draft creation or upload fails, rerun **Draft release from build** with the same build ID. This also works for older runs whose draft step failed, while all three installer artifacts are available. If a package build fails, use **Re-run failed jobs** on the build run. GitHub lists the installer downloads under **Artifacts** on that run.

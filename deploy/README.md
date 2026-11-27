# Deploying Wardpay

Wardpay runs as one Node server behind Caddy (automatic HTTPS) on an Ubuntu VPS.

**Why a server with a fixed IP:** HSP Agentic Payment only answers calls from IP addresses the HSP team has allowlisted. Serverless hosts like Vercel have no fixed IP, so they can't make live HSP calls.

## What you need

- An Ubuntu 22.04 or 24.04 VPS with a fixed public IP, and root SSH access.
- A hostname for HTTPS.
  - With your own domain: point an A record to the server.
  - Without one: use `<ip-with-dashes>.sslip.io`, for example `203-0-113-7.sslip.io` for the IP 203.0.113.7; it already resolves to that IP.
- A browser wallet (MetaMask, OKX Wallet, Rabby…) with:
  - **HSK testnet** added: chain 133, RPC `https://testnet.hsk.xyz`, currency HSK, explorer `https://testnet-explorer.hsk.xyz`;
  - tHSK from the faucet, and test USDC on chain 133.
- For the mainnet contract: a little HSK on HSK Chain mainnet (chain 177).

## Server layout

| Path                              | What                                               | Owner, mode        |
| --------------------------------- | -------------------------------------------------- | ------------------ |
| `/opt/wardpay/releases/<time>/`   | one folder per release (the last 4 are kept)       | `wardpay`          |
| `/opt/wardpay/current`            | link to the live release                           | `wardpay`          |
| `/etc/wardpay/wardpay.env`        | configuration and secrets                          | `root:wardpay 640` |
| `/var/lib/wardpay/wardpay.sqlite` | the database                                       | `wardpay 600`      |
| `/var/lib/wardpay/backups/`       | daily backups (14 kept)                            | `wardpay`          |
| `wardpay.service`                 | the app on `127.0.0.1:3000`, hardened systemd unit |                    |
| Caddy                             | HTTPS on 443, redirect from 80                     |                    |

## First deploy

### 1. Make the release tarball

On your computer, in the repository, after `git pull`:

```bash
git archive --format=tar.gz -o wardpay.tar.gz main
```

### 2. Copy it to the server

```bash
scp wardpay.tar.gz root@<server-ip>:/root/
```

### 3. Set up the server

On the server:

```bash
mkdir -p /root/wardpay-src && tar -xzf /root/wardpay.tar.gz -C /root/wardpay-src
```

```bash
bash /root/wardpay-src/deploy/install.sh <hostname>
```

### 4. Release

```bash
bash /root/wardpay-src/deploy/release.sh /root/wardpay.tar.gz
```

The app is now live at `https://<hostname>`, with HSP simulated (`HSP_MODE=mock`) and no registry yet.

### 5. Deploy the PayeeRegistry from your wallet

1. Open `https://<hostname>/registry`.
2. Connect your wallet, choose **HSK Chain testnet (133)** and press **Deploy PayeeRegistry**.
3. Copy the contract address it shows.
4. Edit the env file:

```bash
nano /etc/wardpay/wardpay.env
```

Set `REGISTRY_ADDRESS=0x…`, then restart:

```bash
systemctl restart wardpay
```

### 5b. Or do steps 5–6 with throwaway testnet wallets (no browser wallet needed)

`testnet-setup.mjs` creates three throwaway testnet wallets on the server (payer, vendor owner, vendor payout). Their keys go to `/etc/wardpay/testnet-wallets.env` (root only, never printed); only addresses are shown.

Create the wallets and see what to fund:

```bash
node /opt/wardpay/current/deploy/testnet-setup.mjs wallets
```

Send tHSK from the faucet to the payer and the vendor owner (and test USDC to the payer). Then deploy, restart, register and restart:

```bash
node /opt/wardpay/current/deploy/testnet-setup.mjs deploy-registry && systemctl restart wardpay
```

```bash
node /opt/wardpay/current/deploy/testnet-setup.mjs register-vendor && systemctl restart wardpay
```

Check:

```bash
node /opt/wardpay/current/deploy/testnet-setup.mjs status
```

Once HSP is live, pay real invoices end to end (results go to `/var/lib/wardpay/live-runs.jsonl`):

```bash
node /opt/wardpay/current/deploy/live-pay.mjs 10 0.10
```

### 6. Set up the demo vendor (testnet)

First create the demo keys. This prints only the agent's address:

```bash
node /opt/wardpay/current/deploy/demo-keys.mjs
```

Then:

1. In your browser, switch to a **second** test wallet: it becomes the demo vendor's owner.
2. Open `/vendor` and register a business name, a payout address you control, and the agent address that was just printed.
3. Put that owner wallet's address in `DEMO_VENDOR_OWNER=` in `/etc/wardpay/wardpay.env`, then restart:

```bash
systemctl restart wardpay
```

Then approve the vendor for the paying company, with a $500 limit per invoice. The token is read from the env file and never shown:

```bash
TOKEN=$(sed -n 's/^ADMIN_TOKEN=//p' /etc/wardpay/wardpay.env); OWNER=$(sed -n 's/^DEMO_VENDOR_OWNER=//p' /etc/wardpay/wardpay.env); curl -fsS -X POST https://<hostname>/api/admin/vendors -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d "{\"owner\":\"$OWNER\",\"label\":\"Demo vendor\",\"maxUsd\":\"500\"}"; unset TOKEN
```

The **Send a test invoice** panel now appears on `/app`.

### 7. Turn on live HSP (once HSP has allowlisted the server's IP)

In `/etc/wardpay/wardpay.env`:

- set `HSP_MODE=live`;
- set `HSP_MERCHANT_NAME` to the team name HSP gave you.

Then restart and check:

```bash
systemctl restart wardpay
```

```bash
bash /opt/wardpay/current/deploy/verify.sh <hostname>
```

`verify.sh` prints PASS or FAIL for each check, including "HSP answers this server".

### 8. Mainnet contract (required for the demo and the prize)

On `/registry` (before `REGISTRY_ADDRESS` is set), or on a local copy of the app, choose **HSK Chain mainnet (177)** and deploy. Record the address in the README.

## Updates

Make a new tarball, copy it over (steps 1–2), then:

```bash
bash /opt/wardpay/current/deploy/release.sh /root/wardpay.tar.gz
```

The release script:

- backs up the database first;
- builds the new release as the `wardpay` user;
- switches to it, and rolls back to the previous release by itself if it doesn't answer within 30 seconds.

## Day to day

| Task         | Command                                                 |
| ------------ | ------------------------------------------------------- |
| Logs         | `journalctl -u wardpay -f`                              |
| Status       | `systemctl status wardpay`                              |
| Health check | `bash /opt/wardpay/current/deploy/verify.sh <hostname>` |
| Backup now   | `wardpay-backup`                                        |

## Restore a backup

Stop the app:

```bash
systemctl stop wardpay
```

Copy a backup over the database, replacing the timestamp with the backup you want:

```bash
install -m 600 -o wardpay -g wardpay /var/lib/wardpay/backups/wardpay-<time>.sqlite /var/lib/wardpay/wardpay.sqlite
```

Start it again:

```bash
systemctl start wardpay
```

## If a secret leaks

| Leaked        | What to do                                                                                                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ADMIN_TOKEN` | Replace it with `openssl rand -hex 32` in the env file, then restart.                                                                                                        |
| Demo keys     | Delete both `DEMO_*_KEY` lines and run `demo-keys.mjs` again. Then, from the vendor's owner wallet, replace the agent at `/vendor`.                                          |
| A wallet key  | Move its funds to a new wallet at once. For a vendor owner, propose new routes from a new wallet and cancel any change you didn't make; the 72-hour wait gives you the time. |

## Firewall

`install.sh` allows SSH, 80 and 443 in ufw. If ufw is off, turn it on yourself:

```bash
ufw enable
```

The app itself listens only on `127.0.0.1:3000`.

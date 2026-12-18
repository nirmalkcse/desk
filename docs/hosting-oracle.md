# A free Desk server on Oracle Cloud (Always Free)

This gives your team one Desk server, on all the time, at no cost, with HTTPS. The desktop app can then open it
by default, so nobody pastes an address. You make the Oracle account yourself (it's yours); everything after that
is copy and paste. About 30 minutes, most of it waiting.

## 1. The account and the machine

1. Sign up at **oracle.com/cloud/free**. It asks for a card to check you're a person; Always Free resources are
   never charged. Pick a **home region** near your team: it can't be changed later.
2. In the console: **Compute → Instances → Create instance**.
   - **Image:** Canonical Ubuntu 24.04.
   - **Shape:** Ampere **VM.Standard.A1.Flex**, 2 OCPUs and 12 GB memory (Always Free allows up to 4 and 24).
     If it says "out of capacity", try again later or pick another availability domain.
   - **Networking:** keep "assign a public IPv4 address".
   - **SSH keys:** "Generate a key pair for me", and **save the private key**. You'll need it to log in.
3. Create. When it's running, note its **Public IP address**.

## 2. Open the web ports

Oracle blocks everything but SSH by default, in two places:

1. **Networking → Virtual cloud networks →** your network **→ Security Lists → Default →
   Add Ingress Rules**: source `0.0.0.0/0`, TCP, destination ports `80,443`.
2. On the machine itself (step 3), the firewall too; the commands below do it.

## 3. An address

Desk needs a name for HTTPS. Free choices:

- **Your own domain**, if you have one: add an `A` record such as `desk.example.com` → the public IP.
- **No domain:** use `<IP with dashes>.sslip.io`, which always points at that IP. For 140.238.1.2 that's
  `140-238-1-2.sslip.io`. It works with HTTPS straight away.

## 4. Desk itself

Log in (Windows Terminal or macOS Terminal):

```bash
ssh -i path/to/your-private-key ubuntu@<public IP>
```

Then, on the machine:

```bash
# the firewall: allow the web
sudo iptables -I INPUT 6 -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save

# Docker
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu && newgrp docker

# Desk
git clone https://github.com/nirmalkcse/desk.git && cd desk
./setup.sh
```

`setup.sh` asks a few questions. For **its address**, give the name from step 3 (without `https://`). Say no to
big calls and to Postgres unless you need them. It writes `.env` and starts Desk; HTTPS arrives by itself within
a minute.

Make yourself the server's admin: add your email to `.env` and restart, then confirm the email in Desk.

```bash
echo "DESK_ADMINS=you@example.com" >> .env && docker compose up -d
```

(Without email set up, the server prints a one-time setup code instead: `docker compose logs desk | grep code`.)

## 5. The desktop app opens it by default

In GitHub: **Settings → Secrets and variables → Actions → Variables → New repository variable**:
`DESK_SERVER_URL` = `https://<your address>`. The next installers the workflow builds open your server straight
away. (People can still choose "On this computer" from the tray: *Change where Desk lives*.)

## Keeping it going

- **Updates:** `cd desk && git pull && docker compose up -d --build`
- **Backups:** Desk keeps nightly backups in its data volume; `npm run backup` / `restore` are in the README.
- Oracle may reclaim Always Free machines that sit idle for a long time; a team using Desk keeps it busy.

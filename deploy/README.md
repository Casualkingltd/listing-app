# ListFlow on your own server (Amazon Lightsail, London)

`deploy/listflow` sets up an Ubuntu 24.04 server: ListFlow and Caddy (which gets the https certificate) run in Docker, with data in `/opt/listflow/data`.

1. **Before:** on Railway add a variable `MOVE_TOKEN` (32+ random letters and numbers). It lets the new server copy the data from `/move/export`.
2. **Set up a test copy** on the new server:
   `curl -fsSL https://raw.githubusercontent.com/casualkingltd/listing-app/main/deploy/listflow -o listflow && sudo bash listflow setup`
   It asks for the old address, the new address, and everything from Railway's Raw Editor. The test copy has no way out to the internet and nothing can be saved on it, so it cannot reach a marketplace or renew a login.
3. **Go live:** on Railway set `LISTFLOW_PAUSED=1`. When it has deployed, run `sudo listflow switch`. It takes the last copy, checks it, and starts syncing.
4. **After:** on Railway add `MOVED_TO=https://NEW-ADDRESS` and remove `LISTFLOW_PAUSED` and `MOVE_TOKEN`, all in one deploy. Without `MOVED_TO` in place, Railway would start syncing again. The old address then sends every visit, photos included, to the new one.
5. Change the callback addresses at eBay, Etsy, Amazon and TikTok, and eBay's account-deletion address.

**Going back:** run `sudo listflow back` on the new server, and only then remove `LISTFLOW_PAUSED` and `MOVED_TO` on Railway. Recent orders still waiting to be sent come in again on Railway, but edits, labels and stock changes made on the new server do not. Etsy and TikTok may need connecting again, because the new server may have renewed their logins. Never let both run live.

After the switch the server checks GitHub every 2 minutes and installs what is merged to `main`. A version that does not start is put back to the one before. Other commands: `sudo listflow status`, `logs`, `restart`, `update`, `copy` (fresh test copy, only before going live).

Turn on automatic snapshots for the server in Lightsail: they are the backups.

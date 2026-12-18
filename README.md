# Tips

Create a tip jar at **Tips → New TipJar**. Choose Lightning, on-chain, or
both, then share the public link. Each checkout gets its own Lightning invoice
or native LNbits mainnet address. On-chain tips must exceed the configured
limit in sats after currency conversion. A checkout settles when the confirmed
total at its address reaches the requested amount.

## Setup and upgrades

Use LNbits with the WASM APIs from `dev` at `8cb59c1d` (1.8.0-rc1).
Choose a Lightning wallet that can receive payments and/or a receive-ready
native mainnet wallet. Enable on-chain payments and keep the wallet's chain
scan up to date if accepting Bitcoin on-chain. No Watchonly or SatsPay extension
is required. Reconfigure old Watchonly jars and save existing jars again to
enable scheduled recovery. There is no import from Python TipJar.

Review the permissions in `config.json` before installation.

- Storage uses `ext.storage.read`, `ext.storage.write` and a restricted
  `ext.storage.read_public` profile for jar details.
- Wallet selection, invoicing and settlement use `wallet.list`,
  `wallet.create_invoice_public`, `wallet.invoice_status`, `utils.basic`,
  `onchain.reserve_address_public` and `onchain.payments.read`.
- `scheduler.user` checks up to eight pending tips per account each minute.
  Automatic checks end after seven days or a failed invoice. Use **Check
  payment** in the tips table to recheck a later payment.
- Optional Lightning platform support needs the user's
  `wallet.pay_invoice_background` grant. A split is attempted only if the
  wallet, percentage and recipient still match the original checkout.
  Review pending or unconfirmed payouts in the wallet. Tips never resends
  them automatically.
- `http.request` allows the existing price lookup at `https://mempool.space`.
  To enable webhooks, an administrator must also allow the receiver's exact
  public HTTPS origin in the extension permissions. Set the full URL on the
  jar. Local and private destinations are unsupported.

## Managing payments

The public page checks payment status with LNbits. The payment event or
scheduled job handles any outbound requests. Webhooks POST JSON with
`id`, `tipjar`, `name`, `message`, `sats`, `method` and `paid`. Deduplicate
using `X-LNbits-Tip-ID`. A 2xx response marks delivery complete. After a
failure or lost response, verify receipt before choosing **Retry webhook**.
Changing the destination disables retries for previous checkouts.

Search all tips or select a specific jar. Owners can edit a name or message,
delete a tip, or export filtered jars and tips as CSV. Deletion stops
tracking and does not reverse payments. Each jar holds up to 10,000 tips.
LNbits confirms the CSV download, escapes spreadsheet formulas and limits
exports to 10,000 rows and 1 MiB. Narrow the search for larger exports.

## Build and test

The frontend is served directly from `ui/` and `static/`. LNbits loads the
compiled Rust component at `wasm/module.wasm`.

```sh
rustup target add wasm32-wasip2
npm --prefix dev run check
cargo test --manifest-path dev/Cargo.toml --locked --lib
node --test dev/scripts/*.test.cjs
npm --prefix dev run build:wasm
```

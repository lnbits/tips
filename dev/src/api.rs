use crate::lnbits::extension::{host as wit, utils_currencies as fx};
use crate::{host, input::*, Reply};
use serde_json::{json, Value};
const JARS: &str = "tip_jars";
const TIPS: &str = "tips";

pub fn create_tip_jar(req: &Value) -> Reply {
    save_jar(req, false)
}
pub fn update_tip_jar(req: &Value) -> Reply {
    save_jar(req, true)
}
pub fn list_tip_jars(req: &Value) -> Reply {
    let mut opts = page_options(req);
    opts["searchFields"] = json!([
        "title",
        "description",
        "wallet_name",
        "onchain_wallet_name",
        "thank_you_message"
    ]);
    opts["sortBy"] = if req["sortBy"] == "title" {
        "title"
    } else {
        ""
    }
    .into();
    let p = host::page(JARS, opts)?;
    let jars = p.rows.iter().map(jar_view).collect::<Result<Vec<_>, _>>()?;
    Ok(json!({"jars":jars,"total":p.total}))
}
pub fn delete_tip_jar(req: &Value) -> Reply {
    let id = required(&req["jarId"], "jarId", 128)?;
    let mut row = host::get(JARS, &id)?;
    if row.is_null() {
        return Err("Tip jar not found.".into());
    }
    // Disable checkout first. A large deletion can safely resume on the next request.
    row["deleting"] = true.into();
    host::set(JARS, &row)?;
    let page = host::page(TIPS, json!({"filters":{"jar_id":id},"limit":40}))?;
    for tip in &page.rows {
        host::delete(TIPS, s(&tip["id"]))?;
    }
    let more = page.total > page.rows.len() as u64;
    if !more {
        host::delete(JARS, &id)?;
    }
    Ok(json!({"id":id,"deleted":!more,"more":more}))
}
pub fn list_tip_jar_tips(req: &Value) -> Reply {
    let mut opts = page_options(req);
    let jar = if req["jarId"].is_null() {
        Value::Null
    } else {
        let id = required(&req["jarId"], "jarId", 128)?;
        opts["filters"] = json!({"jar_id":id});
        jar_view(&jar(&id, false)?)?
    };
    opts["searchFields"] = json!(["id", "jar_id", "name", "message", "payment_hash", "address"]);
    opts["sortBy"] = match s(&req["sortBy"]) {
        "amountSat" => "amount_sat",
        "jarTitle" => "jar_id",
        "name" => "name",
        "paid" => "paid",
        "paidAt" => "paid_at",
        "paymentHash" => "payment_hash",
        _ => "created_at",
    }
    .into();
    let p = host::page(TIPS, opts)?;
    let tips: Vec<_> = p
        .rows
        .iter()
        .map(|t| {
            json!({
                "id":t["id"], "jarId":t["jar_id"], "jarTitle":jar.get("title").unwrap_or(&t["jar_id"]),
                "amountSat":t["amount_sat"], "name":t["name"], "message":t["message"],
                "paid":t["paid"], "createdAt":t["created_at"], "paidAt":t["paid_at"],
                "paymentHash":t["payment_hash"], "address":t["address"],
                "method":string_or(&t["method"],"lightning"),
                "webhookStatus":t["webhook_status"], "payoutStatus":t["payout_status"]
            })
        })
        .collect();
    Ok(json!({"jar":jar,"tips":tips,"total":p.total}))
}
pub fn list_tip_wallets(_: &Value) -> Reply {
    Ok(json!({"wallets":host::wallets()}))
}
pub fn list_tip_onchain_wallets(_: &Value) -> Reply {
    Ok(json!({"wallets":host::receiving_wallets()}))
}
pub fn get_bitcoin_rate(_: &Value) -> Reply {
    let rate = fx::rate(&fx::CurrencyRateRequest {
        currency: "USD".into(),
    });
    if !rate.price.is_finite() || rate.price <= 0. {
        return Err("LNbits returned an invalid Bitcoin price.".into());
    }
    let (rates, error) = match external_rates() {
        Ok(r) => (r, String::new()),
        Err(e) => {
            host::log(&format!("tips: mempool rate unavailable: {e}"), "warning");
            (vec![], e)
        }
    };
    Ok(
        json!({"source":"LNbits","currency":"USD","btcUsd":rate.price,"satsPerUsd":rate.rate.round(),"sampleAmountSat":1000,"sampleAmountUsd":(rate.price/1000.).round()/100.,
        "fetchedAt":host::now(),"externalRates":rates,"externalRateError":error,"externalRateSource":"mempool.space"}),
    )
}
pub fn list_tip_currencies(_: &Value) -> Reply {
    Ok(json!({"currencies":currencies("sat")}))
}
pub fn get_public_tip_jar(req: &Value) -> Reply {
    let id = required(&req["jarId"], "jarId", 128)?;
    let row = jar(&id, true)?;
    let public = json!({"id":id,"title":row["title"],"description":row["description"],
        "currency":row["currency"],"paymentMethod":row["payment_method"],
        "onchainLimit":row["onchain_limit"],"suggestedAmounts":row["suggested_amounts"],
        "thankYouMessage":row["thank_you_message"]});
    Ok(json!({"jar":public,"tips":[],"currencies":currencies(string_or(&row["currency"],"sat"))}))
}
pub fn create_tip_invoice(req: &Value) -> Reply {
    let jar_id = required(&req["jarId"], "jarId", 128)?;
    let row = jar(&jar_id, false)?;
    let currency = currency(first(&[&req["currency"], &row["currency"]]))?;
    let amount = amount(alias(req, "amount", "amountSat"), &currency)
        .ok_or("Enter a positive amount in whole sats or fiat.")?;
    // Convert once so the threshold, invoice and settlement always use the same sats.
    let sat = if currency == "sat" {
        amount as u64
    } else {
        fx::fiat_to_sats(&fx::FiatToSatsRequest { amount, currency }).amount_sat
    };
    if sat == 0 || sat > 2_100_000_000_000_000 {
        return Err("Invalid converted tip amount.".into());
    }
    let method = string_or(&req["method"], "lightning");
    let wallet = receiving_wallet(&row, method, sat)?;
    // Retain the former public-append quota when using owner-context storage.
    if host::page(TIPS, json!({"filters":{"jar_id":jar_id},"limit":1}))?.total >= 10_000 {
        return Err("This tip jar is full.".into());
    }
    let id = host::id("tip");
    let name = clean(&req["name"], 60);
    let message = clean(&req["message"], 280);
    let mut tip = json!({
        "id":id, "jar_id":jar_id, "wallet_id":wallet, "method":method, "amount_sat":sat,
        "name":if name.is_empty(){"Anonymous"}else{&name}, "message":message,
        "webhook":row["webhook"], "support_percent":row["platform_support_percentage"],
        "support_lnurl":row["platform_support_lnurl"], "payment_hash":"", "paid":false,
        "created_at":host::now(), "needs_check":false
    });
    // The host reads the receiving wallet from this private checkout, never the request.
    host::set(TIPS, &tip)?;
    let mut response = if method == "onchain" {
        let (address, token) = host::reserve(&jar_id, &id)?;
        tip["address"] = json!(address);
        tip["status_token"] = token.into();
        json!({"address":address})
    } else {
        let mut memo = s(&row["title"]).to_owned();
        if !message.is_empty() {
            memo.push_str(": ");
            memo.push_str(&message);
        }
        let invoice = host::invoice(&id, sat, &memo)?;
        tip["payment_hash"] = invoice["paymentHash"].clone();
        invoice
    };
    tip["needs_check"] = true.into();
    host::set(TIPS, &tip)?;
    merge(
        &mut response,
        json!({"tipId":id,"amountSat":sat,"method":method}),
    );
    Ok(response)
}

pub fn record_payment(event: &Value) -> Reply {
    let extra = &event["extra"];
    let id = required(&extra["extra_tips"]["tipId"], "tipId", 128)?;
    let mut tip = get_tip(&id)?;
    let source = verify_event(&tip, event)?;
    let hash = s(&event["paymentHash"]);
    if s(&tip["method"]).is_empty() || s(&tip["payment_hash"]).is_empty() {
        // A pre-upgrade row, or an interruption between issue and persisting the hash.
        // Never initiate a payout from a legacy tip without a wallet snapshot.
        let status = host::invoice_status(hash, source);
        if !status.paid
            || status.pending
            || status.failed
            || status.amount_msat != i(&event["amount"])
        {
            return Err("Unconfirmed tip.".into());
        }
        tip["payment_hash"] = hash.into();
    }
    settle(&mut tip, true)
}

pub fn check_tip(req: &Value) -> Reply {
    let mut tip = get_tip(&required(&req["tipId"], "tipId", 128)?)?;
    reconcile(&mut tip, false)
}

pub fn recover_tips(_: &Value) -> Reply {
    // Rotate pending tips before any host call that might trap (e.g. stale chain scans).
    let batch = host::page(
        TIPS,
        json!({"filters":{"needs_check":true},"sortBy":"checked_at","limit":8}),
    )?;
    for mut tip in batch.rows {
        tip["checked_at"] = host::now().into();
        host::set(TIPS, &tip)?;
        reconcile(&mut tip, true)?;
    }
    Ok(json!({"pendingBefore":batch.total}))
}

pub fn update_tip(req: &Value) -> Reply {
    let mut tip = get_tip(&required(&req["tipId"], "tipId", 128)?)?;
    let name = clean(&req["name"], 60);
    tip["name"] = if name.is_empty() {
        "Anonymous".into()
    } else {
        name.into()
    };
    tip["message"] = clean(&req["message"], 280).into();
    host::set(TIPS, &tip)?;
    Ok(json!({"id":tip["id"]}))
}

pub fn delete_tip(req: &Value) -> Reply {
    let id = required(&req["tipId"], "tipId", 128)?;
    get_tip(&id)?;
    host::delete(TIPS, &id)?;
    Ok(json!({"id":id,"deleted":true}))
}

pub fn retry_webhook(req: &Value) -> Reply {
    let mut tip = get_tip(&required(&req["tipId"], "tipId", 128)?)?;
    if tip["paid"] != true
        || matches!(
            s(&tip["webhook_status"]),
            "" | "delivered" | "queued" | "disabled"
        )
        || s(&tip["webhook"]).is_empty()
    {
        return Err("No outstanding webhook.".into());
    }
    deliver(&mut tip)?;
    Ok(json!({"status":tip["webhook_status"]}))
}

fn verify_event<'a>(tip: &'a Value, event: &Value) -> Result<&'a str, String> {
    let extra = &event["extra"];
    let id = s(&tip["id"]);
    let legacy = s(&tip["method"]).is_empty();
    let source = if legacy { s(&tip["jar_id"]) } else { id };
    let hash = s(&event["paymentHash"]);
    if event["extension"] != "tips"
        || id.is_empty()
        || extra["extra_tips"]["tipId"] != id
        || event["pending"] != false
        || event["status"] != "success"
        || extra["source_id"] != source
        || hash.is_empty()
        || i(&tip["amount_sat"]) <= 0
        || event["amount"].as_i64() != i(&tip["amount_sat"]).checked_mul(1000)
        || (!legacy && (tip["method"] != "lightning" || event["walletId"] != tip["wallet_id"]))
        || (!s(&tip["payment_hash"]).is_empty() && tip["payment_hash"] != hash)
    {
        return Err("Payment does not match tip.".into());
    }
    Ok(source)
}

fn get_tip(id: &str) -> Reply {
    let tip = host::get(TIPS, id)?;
    if tip.is_null() {
        return Err("Tip not found.".into());
    }
    Ok(tip)
}

fn reconcile(tip: &mut Value, background: bool) -> Reply {
    if tip["paid"] == true {
        return settle(tip, background);
    }
    let amount = i(&tip["amount_sat"]);
    if amount <= 0 {
        return Err("Invalid tip.".into());
    }
    let mut failed = false;
    let paid = match s(&tip["method"]) {
        "onchain" if !s(&tip["status_token"]).is_empty() => host::confirmed(tip) >= amount as u64,
        "lightning" if !s(&tip["payment_hash"]).is_empty() => {
            let status = host::invoice_status(s(&tip["payment_hash"]), s(&tip["id"]));
            failed = status.failed;
            status.paid && !status.pending && !status.failed && status.amount_msat == amount * 1000
        }
        _ => return Err("Payment unavailable.".into()),
    };
    if paid {
        return settle(tip, background);
    }
    // Keep late settlements recoverable by explicit checks even after automatic polling ends.
    if tip["needs_check"] == true
        && (failed || host::now() > i(&tip["created_at"]) as u64 + 7 * 86400)
    {
        tip["needs_check"] = false.into();
        host::set(TIPS, tip)?;
    }
    Ok(json!({"paid":false,"failed":failed}))
}

fn settle(tip: &mut Value, background: bool) -> Reply {
    // All checkout, event, schedule and moderation exports share the owner's sync lock.
    if tip["paid"] == true && (!background || tip["needs_check"] != true) {
        return Ok(json!({"paid":true}));
    }
    let jar = jar(s(&tip["jar_id"]), false)?;
    let payout = should_pay_platform(tip, &jar);
    let notify = !s(&tip["webhook"]).is_empty() && tip["webhook"] == jar["webhook"];
    if tip["paid"] != true {
        tip["paid"] = true.into();
        tip["paid_at"] = host::now().into();
    }
    // Never initiate network requests in a public poll. A host error can identify
    // the configured destination. The event or recovery job drains this work.
    if !background {
        tip["needs_check"] = (payout || notify).into();
        tip["webhook_status"] = if notify { "queued" } else { "disabled" }.into();
        tip["payout_status"] = if payout { "queued" } else { "skipped" }.into();
        host::set(TIPS, tip)?;
        return Ok(json!({"paid":true}));
    }
    // Persist the claim before either external side effect. Never retry an uncertain payout.
    merge(
        tip,
        json!({"needs_check":false,
        "payout_status":if payout{"unconfirmed"}else{"skipped"},
        "webhook_status":if notify{"pending"}else{"disabled"}}),
    );
    host::set(TIPS, tip)?;
    if payout {
        tip["payout_status"] = platform_payment(&jar, tip).into();
        host::set(TIPS, tip)?;
    }
    if notify {
        deliver(tip)?;
    }
    Ok(json!({"paid":true}))
}

fn deliver(tip: &mut Value) -> Result<(), String> {
    let jar = jar(s(&tip["jar_id"]), false)?;
    if s(&tip["webhook"]).is_empty() || tip["webhook"] != jar["webhook"] {
        return Err("Webhook destination changed.".into());
    }
    // A denied origin or network failure can trap the invocation without returning a status.
    tip["webhook_status"] = "unconfirmed".into();
    host::set(TIPS, tip)?;
    let code = host::post_webhook(
        s(&tip["webhook"]),
        s(&tip["id"]),
        json!({
            "id":tip["id"],"tipjar":tip["jar_id"],"name":tip["name"],"message":tip["message"],
            "sats":tip["amount_sat"],"method":tip["method"],"paid":true
        }),
    );
    tip["webhook_status"] = if (200..300).contains(&code) {
        "delivered".into()
    } else {
        format!("HTTP {code}").into()
    };
    host::set(TIPS, tip)
}

fn save_jar(req: &Value, update: bool) -> Reply {
    let id = if update {
        required(&req["jarId"], "jarId", 128)?
    } else {
        host::id("tipjar")
    };
    let mut row = if update { jar(&id, false)? } else { json!({}) };
    let method = string_or(&req["paymentMethod"], "lightning");
    if !matches!(method, "lightning" | "onchain" | "both") {
        return Err("Invalid payment method.".into());
    }
    let onchain = method != "lightning";
    let currency = currency(&req["currency"])?;
    let mut wallet = String::new();
    let mut wallet_name = String::new();
    let mut chain = String::new();
    let mut chain_name = String::new();
    let mut limit = 0;
    if onchain {
        chain = required(&req["onchainWalletId"], "onchainWalletId", 128)?;
        let wallets = host::receiving_wallets();
        let selected = wallets
            .iter()
            .find(|w| w["id"] == chain)
            .ok_or("Select a receive-ready mainnet wallet.")?;
        chain_name = clean(&selected["title"], 120);
        limit = integer(&req["onchainLimit"], 0, 0, 2_100_000_000_000_000)?;
    }
    if method != "onchain" {
        wallet = required(&req["walletId"], "walletId", 128)?;
        let wallets = host::wallets();
        let selected = wallets
            .iter()
            .find(|w| w["id"] == wallet)
            .ok_or("Select a receiving Lightning wallet.")?;
        wallet_name = clean(&selected["name"], 120);
    }
    let webhook = s(&req["webhook"]).trim();
    validate_webhook(webhook)?;
    let enabled = matches!(
        s(&req["platformSupportMode"]).trim(),
        "platform" | "pay_platform"
    ) || req["platformSupportEnabled"] == true;
    let (percent, lnurl) = if enabled {
        if method == "onchain" {
            return Err("Platform support is only available for Lightning jars.".into());
        }
        let n = integer(&req["platformSupportPercentage"], 0, 1, 100)
            .map_err(|_| "Platform support percentage must be an integer from 1 to 100.")?;
        (
            n,
            required(&req["platformSupportLnurl"], "platform LNURL", 2048)?,
        )
    } else {
        (0, String::new())
    };
    let title = clean(&req["title"], 80);
    let thanks = clean(&req["thankYouMessage"], 160);
    let mut amounts = Vec::new();
    for raw in req["suggestedAmounts"].as_array().into_iter().flatten() {
        if let Some(v) = amount(raw, &currency) {
            if !amounts.contains(&v) {
                amounts.push(v);
            }
            if amounts.len() == 6 {
                break;
            }
        }
    }
    let amounts = if amounts.is_empty() {
        if currency == "sat" {
            json!([100, 500, 1000])
        } else {
            json!([1, 5, 10])
        }
    } else {
        json!(amounts)
    };
    let now = host::now();
    if !update {
        let slug = slug(s(&req["slug"]));
        row["slug"] = if slug.is_empty() { id.clone() } else { slug }.into();
        row["created_at"] = now.into();
    }
    merge(
        &mut row,
        json!({"id":id,"title":if title.is_empty(){"Tip jar"}else{&title},"description":clean(&req["description"],280),
        "payment_method":method,"currency":currency,"wallet_id":wallet,"wallet_name":wallet_name,
        "onchain_wallet_id":chain,"onchain_wallet_name":chain_name,"onchain_address":"",
        "onchain_limit":limit,"webhook":webhook,"suggested_amounts":amounts,
        "thank_you_message":if thanks.is_empty(){"Thanks for the tip."}else{&thanks},"platform_support_enabled":enabled,
        "platform_support_percentage":percent,"platform_support_lnurl":lnurl,"updated_at":now}),
    );
    host::ensure_recovery()?;
    host::set(JARS, &row)?;
    host::log(&format!("tips: saved jar {id}"), "info");
    jar_view(&row)
}
fn jar(id: &str, public: bool) -> Reply {
    let row = if public {
        host::get_public(JARS, id)?
    } else {
        host::get(JARS, id)?
    };
    if row.is_null() || row["deleting"] == true {
        Err("Tip jar not found.".into())
    } else {
        Ok(row)
    }
}
fn jar_view(j: &Value) -> Reply {
    let mut view = json!({"id":j["id"],"paymentMethod":string_or(&j["payment_method"],"lightning"),"currency":currency(&j["currency"])?,
        "walletId":s(&j["wallet_id"]),"onchainWalletId":s(&j["onchain_wallet_id"]),"onchainLimit":j["onchain_limit"],
        "onchainWalletName":j["onchain_wallet_name"],"webhook":j["webhook"],"deleting":j["deleting"],
        "platformSupportMode":if j["platform_support_enabled"]==true{"platform"}else{"none"},
        "platformSupportPercentage":i(&j["platform_support_percentage"]),"platformSupportLnurl":s(&j["platform_support_lnurl"])});
    for (key, field) in [
        ("title", "title"),
        ("description", "description"),
        (
            "walletName",
            if j["payment_method"] == "onchain" {
                "onchain_wallet_name"
            } else {
                "wallet_name"
            },
        ),
        ("slug", "slug"),
        ("suggestedAmounts", "suggested_amounts"),
        ("thankYouMessage", "thank_you_message"),
        ("createdAt", "created_at"),
        ("updatedAt", "updated_at"),
    ] {
        if let Some(v) = j.get(field) {
            view[key] = v.clone();
        }
    }
    Ok(view)
}
fn currency(v: &Value) -> Result<String, String> {
    let c = clean(v, 8).to_uppercase();
    if matches!(c.as_str(), "" | "SAT" | "SATS") {
        Ok("sat".into())
    } else if fx::list_currencies().currencies.contains(&c) {
        Ok(c)
    } else {
        Err("currency is not supported.".into())
    }
}
fn currencies(default: &str) -> Vec<String> {
    let mut out = vec!["sat".into()];
    for c in std::iter::once(default.to_owned()).chain(fx::list_currencies().currencies) {
        if !c.is_empty() && !out.contains(&c) {
            out.push(c);
        }
    }
    out
}
fn amount(v: &Value, c: &str) -> Option<f64> {
    let n = num(v, 0.);
    if v.is_boolean()
        || !n.is_finite()
        || n <= 0.
        || n > 2_100_000_000_000_000.
        || (c == "sat" && n.fract() != 0.)
    {
        None
    } else if c != "sat" && (n > 1e7 || n < 0.01) {
        None
    } else {
        format!("{n:.2}").parse().ok()
    }
}
fn slug(value: &str) -> String {
    let mut out = String::new();
    let mut invalid = false;
    for c in value.trim().to_lowercase().chars() {
        if c.is_ascii_alphanumeric() || matches!(c, '-' | '_') {
            if invalid {
                out.push('-');
                invalid = false;
            }
            out.push(c);
        } else {
            invalid = true;
        }
    }
    out.trim_matches('-').chars().take(64).collect()
}
fn page_options(req: &Value) -> Value {
    let (limit, offset) = pagination(req, 10);
    json!({"limit":limit,"offset":offset,"search":clean(&req["search"],256),"descending":req["descending"]==true||req["descending"]=="true"})
}
fn external_rates() -> Result<Vec<Value>, String> {
    let r = wit::http_request(&wit::HttpRequestOptions {
        method: "GET".into(),
        url: "https://mempool.space/api/v1/prices".into(),
        headers: vec![],
        body: None,
    });
    if r.status_code != 200 {
        return Err(format!("mempool.space returned HTTP {}.", r.status_code));
    }
    let data: Value = serde_json::from_str(&r.body).map_err(|_| "Invalid price response.")?;
    let time = i(&data["time"]);
    let time = if time > 0 { time as u64 } else { host::now() };
    Ok([("USD","🇺🇸"),("EUR","🇪🇺"),("GBP","🇬🇧"),("CAD","🇨🇦"),("CHF","🇨🇭"),("AUD","🇦🇺"),("JPY","🇯🇵")].into_iter().filter_map(|(currency,flag)|{
        let price=num(&data[currency],0.);(price.is_finite()&&price>0.).then(||json!({"source":"mempool.space","currency":currency,"flag":flag,"price":price,"fetchedAt":time}))
    }).collect())
}
fn receiving_wallet<'a>(row: &'a Value, method: &str, sat: u64) -> Result<&'a Value, String> {
    let wallet = match method {
        "lightning" if row["payment_method"] != "onchain" => &row["wallet_id"],
        "onchain" if matches!(s(&row["payment_method"]), "onchain" | "both") => {
            if sat <= row["onchain_limit"].as_u64().unwrap_or_default() {
                return Err("The amount must exceed the jar's on-chain limit.".into());
            }
            &row["onchain_wallet_id"]
        }
        _ => return Err("Payment method unavailable.".into()),
    };
    if s(wallet).is_empty() {
        return Err("Ask the owner to configure a receiving wallet.".into());
    }
    Ok(wallet)
}

fn should_pay_platform(tip: &Value, jar: &Value) -> bool {
    tip["method"] == "lightning"
        && tip["wallet_id"] == jar["wallet_id"]
        && jar["platform_support_enabled"] == true
        && tip["support_percent"] == jar["platform_support_percentage"]
        && tip["support_lnurl"] == jar["platform_support_lnurl"]
        && i(&tip["amount_sat"]) * i(&tip["support_percent"]) >= 100
}

fn validate_webhook(url: &str) -> Result<(), String> {
    if url.is_empty() {
        return Ok(());
    }
    let authority = url
        .strip_prefix("https://")
        .unwrap_or("")
        .split(['/', '?'])
        .next()
        .unwrap_or("");
    let host = authority.split(':').next().unwrap_or("");
    if url.len() > 2048
        || url.contains(['#', '\\'])
        || url.chars().any(|c| c.is_control() || c.is_whitespace())
        || !host.contains('.')
        || host.ends_with('.')
        || host.to_ascii_lowercase().ends_with(".localhost")
        || !host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-'))
        || host.bytes().all(|b| b.is_ascii_digit() || b == b'.')
        || authority.contains('@')
        || authority
            .split_once(':')
            .is_some_and(|(_, port)| port.parse::<u16>().unwrap_or(0) == 0)
    {
        return Err("Use a public HTTPS webhook domain without credentials.".into());
    }
    // Core enforces approved origins and checks resolved addresses at connection time.
    Ok(())
}

fn platform_payment(j: &Value, t: &Value) -> &'static str {
    let percent = i(&j["platform_support_percentage"]);
    let amount = i(&t["amount_sat"]) * percent / 100;
    let memo = format!(
        "Platform support from {}",
        string_or(&j["title"], "tip jar")
    );
    let r = wit::pay_lnurl(&wit::PayLnurlRequest {
        wallet_id: s(&j["wallet_id"]).into(),
        lnurl: clean(&j["platform_support_lnurl"], 2048),
        amount: amount as f64,
        currency: "sat".into(),
        comment: Some(memo.clone()),
        description: memo,
        max_sat: Some(amount as u64),
        extra: vec![
            ("jarId".into(), s(&j["id"]).into()),
            ("tipId".into(), s(&t["id"]).into()),
            ("platformSupport".into(), "true".into()),
        ],
    });
    if r.ok && r.success && !r.pending {
        "paid"
    } else if r.pending {
        "pending"
    } else {
        "failed"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settlement_requires_an_exact_incoming_payment_match() {
        let tip = json!({"id":"tip1","wallet_id":"ln","method":"lightning","amount_sat":100,
            "payment_hash":"hash"});
        let event = json!({"extension":"tips","walletId":"ln","status":"success","pending":false,
            "amount":100000,"paymentHash":"hash","extra":{"source_id":"tip1","extra_tips":{"tipId":"tip1"}}});
        assert_eq!(verify_event(&tip, &event).unwrap(), "tip1");
        for update in [
            json!({"walletId":"other"}),
            json!({"status":"failed"}),
            json!({"pending":true}),
            json!({"amount":100001}),
            json!({"amount":-100000}),
            json!({"paymentHash":"different"}),
            json!({"extension":"other"}),
            json!({"extra":{"source_id":"other","extra_tips":{"tipId":"tip1"}}}),
            json!({"extra":{"source_id":"tip1","extra_tips":{"tipId":"other"}}}),
        ] {
            let mut changed = event.clone();
            merge(&mut changed, update);
            assert!(verify_event(&tip, &changed).is_err());
        }
    }

    #[test]
    fn already_claimed_tips_have_no_further_side_effects() {
        let mut tip = json!({"paid":true, "needs_check":false, "payout_status":"unconfirmed"});
        let claimed = tip.clone();
        assert_eq!(settle(&mut tip, true).unwrap(), json!({"paid":true}));
        assert_eq!(tip, claimed);
        tip["needs_check"] = true.into();
        let queued = tip.clone();
        assert_eq!(settle(&mut tip, false).unwrap(), json!({"paid":true}));
        assert_eq!(tip, queued);
    }

    #[test]
    fn threshold_is_exclusive_and_never_disables_lightning() {
        let jar = json!({"payment_method":"both","wallet_id":"ln","onchain_wallet_id":"btc","onchain_limit":500});
        assert!(receiving_wallet(&jar, "onchain", 500).is_err());
        assert_eq!(receiving_wallet(&jar, "onchain", 501).unwrap(), "btc");
        assert_eq!(receiving_wallet(&jar, "lightning", 1).unwrap(), "ln");
        assert!(receiving_wallet(&jar, "other", 501).is_err());
        let old = json!({"payment_method":"onchain","watchonly_wallet_id":"old"});
        assert!(receiving_wallet(&old, "onchain", 501).is_err());
    }

    #[test]
    fn payout_requires_the_original_lightning_wallet_and_unchanged_split() {
        let jar = json!({"wallet_id":"ln","platform_support_enabled":true,
            "platform_support_percentage":5,"platform_support_lnurl":"alice@example.org"});
        let tip = json!({"wallet_id":"ln","method":"lightning","amount_sat":100,
            "support_percent":5,"support_lnurl":"alice@example.org"});
        assert!(should_pay_platform(&tip, &jar));
        for change in [
            json!({"method":"onchain"}),
            json!({"wallet_id":"other"}),
            json!({"support_percent":6}),
            json!({"amount_sat":1}),
            json!({"support_lnurl":"bob@example.org"}),
        ] {
            let mut changed = tip.clone();
            merge(&mut changed, change);
            assert!(!should_pay_platform(&changed, &jar));
        }
    }

    #[test]
    fn reject_unsafe_webhook_settings_before_host_validation() {
        assert!(validate_webhook("").is_ok());
        assert!(validate_webhook("https://hooks.example.org:8443/tips?key=one").is_ok());
        for url in [
            "http://hooks.example.org",
            "https://user@hooks.example.org",
            "https://localhost",
            "https://127.0.0.1/",
            "https://192.168.10.1",
            "https://[::1]/",
            "https://example.org\\@localhost/",
        ] {
            assert!(validate_webhook(url).is_err());
        }
    }

    #[test]
    fn reject_nonpositive_and_fractional_sats() {
        for v in [
            json!(false),
            json!(true),
            json!("NaN"),
            json!(0),
            json!(-1),
            json!(1.1),
        ] {
            assert_eq!(amount(&v, "sat"), None);
        }
        assert_eq!(amount(&json!("21"), "sat"), Some(21.));
    }
}

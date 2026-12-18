use crate::lnbits::extension::host as wit;
use serde_json::{json, Value};

pub fn now() -> u64 {
    wit::now().timestamp
}

pub fn id(prefix: &str) -> String {
    wit::random_id(&wit::RandomIdRequest {
        prefix: prefix.into(),
    })
    .id
}

pub fn log(message: &str, level: &str) {
    wit::log(&wit::LogRequest {
        level: level.into(),
        message: message.into(),
    });
}

pub fn get(table: &str, id: &str) -> Result<Value, String> {
    let r = wit::storage_get(&wit::StorageGetRequest {
        table: table.into(),
        id: id.into(),
    });
    match r.data_json {
        None => Ok(Value::Null),
        Some(s) => serde_json::from_str(&s).map_err(|_| "Invalid stored row.".into()),
    }
}

pub fn get_public(table: &str, id: &str) -> Result<Value, String> {
    let r = wit::storage_get_public(&wit::StorageGetRequest {
        table: table.into(),
        id: id.into(),
    });
    match r.data_json {
        None => Ok(Value::Null),
        Some(s) => serde_json::from_str(&s).map_err(|_| "Invalid stored row.".into()),
    }
}

pub fn set(table: &str, row: &Value) -> Result<(), String> {
    let r = wit::storage_set(&wit::StorageSetRequest {
        table: table.into(),
        data_json: row.to_string(),
    });
    if r.ok {
        Ok(())
    } else {
        Err("Could not save row.".into())
    }
}

pub fn delete(table: &str, id: &str) -> Result<(), String> {
    let r = wit::storage_delete(&wit::StorageDeleteRequest {
        table: table.into(),
        id: id.into(),
    });
    if r.ok {
        Ok(())
    } else {
        Err("Could not delete row.".into())
    }
}

pub struct Page {
    pub rows: Vec<Value>,
    pub total: u64,
}

pub fn page(table: &str, options: Value) -> Result<Page, String> {
    let r = wit::storage_get_paginated(&wit::StoragePaginatedRequest {
        table: table.into(),
        filters_json: options
            .get("filters")
            .map(Value::to_string)
            .unwrap_or_else(|| "{}".into()),
        search: options["search"].as_str().unwrap_or_default().into(),
        search_fields: options["searchFields"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(String::from)
            .collect(),
        sort_by: options["sortBy"].as_str().unwrap_or_default().into(),
        descending: options["descending"] == true,
        limit: options["limit"].as_u64().unwrap_or(25) as u32,
        offset: options["offset"].as_u64().unwrap_or(0) as u32,
    });
    Ok(Page {
        rows: serde_json::from_str(&r.rows_json).map_err(|_| "Invalid stored rows.")?,
        total: r.total,
    })
}

pub fn wallets() -> Vec<Value> {
    wit::list_user_wallets(&wit::WalletsRequest {
        wallet_type: Some("lightning".into()),
    })
    .wallets
    .into_iter()
    .filter(|w| w.receiving_ready)
    .map(|w| {
        let mut r = json!({"id":w.id,"name":w.name});
        if let Some(c) = w.currency {
            r["currency"] = c.into();
        }
        r
    })
    .collect()
}

pub fn invoice(source: &str, sat: u64, memo: &str) -> Result<Value, String> {
    use crate::lnbits::extension::utils_lightning as lightning;
    let v = wit::create_invoice_public(&wit::InvoicePublicRequest {
        source_id: source.into(),
        expiry: Some(86400),
        amount: sat as f64,
        currency: "sat".into(),
        memo: memo.into(),
        extra: vec![("tipId".into(), source.into())],
    });
    let decoded = lightning::decode_invoice(&lightning::Bolt11Request {
        bolt11: v.payment_request.clone(),
    });
    if !decoded.valid
        || decoded.payment_hash.as_deref() != Some(v.payment_hash.as_str())
        || decoded.amount_msat != Some(sat * 1000)
        || decoded.expires_at.unwrap_or_default() <= now()
    {
        return Err("Lightning invoice does not match this tip.".into());
    }
    Ok(json!({"paymentHash":v.payment_hash,"paymentRequest":v.payment_request}))
}

pub fn receiving_wallets() -> Vec<Value> {
    wit::list_user_wallets(&wit::WalletsRequest {
        wallet_type: Some("onchain".into()),
    })
    .wallets
    .into_iter()
    .filter(|w| w.receiving_ready && w.onchain_network.as_deref() == Some("Mainnet"))
    .map(|w| json!({"id":w.id,"title":w.name,"network":w.onchain_network}))
    .collect()
}

pub fn reserve(jar: &str, tip: &str) -> Result<(String, String), String> {
    use crate::lnbits::extension::onchain;
    let r = onchain::reserve_address_public(&onchain::ReserveRequest {
        table: "tips".into(),
        source_id: jar.into(),
        checkout_id: tip.into(),
    });
    if r.network != "Mainnet" || r.address.is_empty() || r.status_token.is_empty() {
        return Err("A mainnet address could not be reserved.".into());
    }
    Ok((r.address, r.status_token))
}

pub fn confirmed(tip: &Value) -> u64 {
    use crate::input::s;
    use crate::lnbits::extension::onchain;
    onchain::payment_status(&onchain::Query {
        wallet_id: s(&tip["wallet_id"]).into(),
        source_id: s(&tip["jar_id"]).into(),
        checkout_id: s(&tip["id"]).into(),
        address: s(&tip["address"]).into(),
        status_token: Some(s(&tip["status_token"]).into()),
    })
    .confirmed_sat
}

pub fn invoice_status(hash: &str, source: &str) -> wit::InvoiceStatusResponse {
    wit::invoice_status(&wit::InvoiceStatusRequest {
        payment_hash: hash.into(),
        source_id: source.into(),
    })
}

pub fn post_webhook(url: &str, id: &str, body: Value) -> u16 {
    wit::http_request(&wit::HttpRequestOptions {
        method: "POST".into(),
        url: url.into(),
        headers: vec![
            ("Content-Type".into(), "application/json".into()),
            ("X-LNbits-Tip-ID".into(), id.into()),
        ],
        body: Some(body.to_string()),
    })
    .status_code
}

pub fn ensure_recovery() -> Result<(), String> {
    use crate::lnbits::extension::scheduler;
    let jobs = scheduler::list_schedules(&scheduler::Query {
        scope: "user".into(),
        limit: 100,
        offset: 0,
    });
    let rows: Vec<Value> =
        serde_json::from_str(&jobs.schedules_json).map_err(|_| "Could not read recovery jobs.")?;
    // Keep an existing job's due time and respect an administrator's pause.
    if !rows.iter().any(|job| job["handler"] == "recover-tips") {
        scheduler::set_schedule(&scheduler::Policy {
            id: None,
            scope: "user".into(),
            handler: "recover-tips".into(),
            cron_expression: "* * * * *".into(),
            timezone: "UTC".into(),
            payload_json: "{}".into(),
            enabled: true,
        });
    }
    Ok(())
}

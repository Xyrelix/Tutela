//! `z:<tenant>:guardian` — Tutela's private guardian. A user seals their
//! Telegram chat id here; Tutela's agent, once granted, asks the enclave to send
//! them a risk alert. Tutela's own database never holds the chat id.
//!
//! Maps (create before first use, read/write for this contract only):
//! - `guardian`: `hex(user DID)` → `{"chat_id": "..."}`
//! - `secrets`:  `telegram_bot_token` → the bot token (seeded by the tenant)

extern crate alloc;

pub mod logic;

#[cfg(target_arch = "wasm32")]
mod guest {
    use alloc::format;
    use alloc::string::{String, ToString};
    use alloc::vec::Vec;

    use serde_json::json;

    use super::logic::{self, GuardianError};

    wit_bindgen::generate!({
        world: "guardian",
        path: "wit",
        generate_all,
    });

    use exports::z::guardian::contracts::{GenericInput, Guest};
    use host::interfaces::{http, kv_store, logging};
    use host::tenant::tenant_context;

    fn map(tail: &str) -> String {
        format!("z:{}:{}", hex::encode(tenant_context::tenant_did()), tail)
    }

    fn input(req: &GenericInput) -> Result<&[u8], String> {
        req.input.as_deref().ok_or_else(|| GuardianError::InvalidInput("missing input".to_string()).to_string())
    }

    fn reply(value: serde_json::Value) -> Result<Vec<u8>, String> {
        serde_json::to_vec(&value).map_err(|e| e.to_string())
    }

    struct Component;

    impl Guest for Component {
        fn enroll(req: GenericInput) -> Result<Vec<u8>, String> {
            let key = logic::self_only_key(tenant_context::calling_user_did().as_deref(), tenant_context::is_delegated())
                .map_err(|e| e.to_string())?;
            let enrollment = logic::parse_enroll(input(&req)?).map_err(|e| e.to_string())?;
            let bytes = serde_json::to_vec(&enrollment).map_err(|e| e.to_string())?;
            kv_store::put(&map(logic::GUARDIAN_MAP_TAIL), &key, &bytes)?;
            // Never log the chat id, only that something happened.
            logging::info("enroll: chat sealed")?;
            reply(json!({ "enrolled": true, "custom": { "guardian_op": "enroll" } }))
        }

        fn alert(req: GenericInput) -> Result<Vec<u8>, String> {
            let key = logic::subject_key(tenant_context::calling_user_did().as_deref()).map_err(|e| e.to_string())?;
            let text = logic::parse_alert(input(&req)?).map_err(|e| e.to_string())?;
            let stored = kv_store::get(&map(logic::GUARDIAN_MAP_TAIL), &key)?
                .ok_or_else(|| GuardianError::NotEnrolled.to_string())?;
            let enrollment: logic::Enrollment =
                serde_json::from_slice(&stored).map_err(|_| GuardianError::CorruptRecord.to_string())?;
            let token = kv_store::get(&map(logic::SECRETS_MAP_TAIL), logic::BOT_TOKEN_KEY)?
                .and_then(|t| String::from_utf8(t).ok())
                .filter(|t| !t.trim().is_empty())
                .ok_or_else(|| GuardianError::NoBotToken.to_string())?;

            let (url, body) = logic::telegram_request(token.trim(), &enrollment.chat_id, &text);
            let response = http::call(&http::Request {
                method: http::Verb::Post,
                url,
                headers: Some(alloc::vec![("Content-Type".to_string(), "application/json".to_string())]),
                payload: Some(body),
            })?;
            let sent = (200..300).contains(&response.code);
            logging::info(&format!("alert: telegram responded {}", response.code))?;
            // The response carries no chat id or message text, only the outcome.
            reply(json!({
                "sent": sent,
                "status": response.code,
                "custom": { "guardian_op": "alert", "sent": sent.to_string() },
            }))
        }

        fn forget(_req: GenericInput) -> Result<Vec<u8>, String> {
            let key = logic::self_only_key(tenant_context::calling_user_did().as_deref(), tenant_context::is_delegated())
                .map_err(|e| e.to_string())?;
            let deleted = kv_store::delete(&map(logic::GUARDIAN_MAP_TAIL), &key)?;
            logging::info("forget: chat deleted")?;
            reply(json!({ "deleted": deleted, "custom": { "guardian_op": "forget" } }))
        }
    }

    export!(Component);
}

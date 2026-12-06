//! Pure logic for the guardian contract: input validation, record keys and the
//! Telegram request. No host calls, so it is unit-testable natively.

use alloc::format;
use alloc::string::{String, ToString};
use alloc::vec::Vec;
use core::fmt;

use serde::{Deserialize, Serialize};

pub const GUARDIAN_MAP_TAIL: &str = "guardian";
pub const SECRETS_MAP_TAIL: &str = "secrets";
pub const BOT_TOKEN_KEY: &[u8] = b"telegram_bot_token";
pub const TELEGRAM_HOST: &str = "api.telegram.org";
/// Telegram's sendMessage limit is 4096 characters; leave headroom.
pub const MAX_ALERT_CHARS: usize = 3500;

/// What the enclave holds per user: the one link Tutela's database no longer keeps.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Enrollment {
    pub chat_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GuardianError {
    NoCallingUser,
    DelegatedCallerNotAllowed,
    InvalidInput(String),
    NotEnrolled,
    CorruptRecord,
    NoBotToken,
}

impl fmt::Display for GuardianError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoCallingUser => f.write_str("no calling user: call this contract through an authenticated T3N session"),
            Self::DelegatedCallerNotAllowed => f.write_str("only the user can do this for themselves; an agent cannot"),
            Self::InvalidInput(e) => write!(f, "invalid input: {e}"),
            Self::NotEnrolled => f.write_str("this user has not enrolled in guardian mode"),
            Self::CorruptRecord => f.write_str("stored enrollment is unreadable"),
            Self::NoBotToken => f.write_str("telegram bot token has not been seeded"),
        }
    }
}

/// `enroll` and `forget`: only the user, acting for themselves. The key is their
/// own DID, so nobody can overwrite or delete another user's enrollment.
pub fn self_only_key(calling_user: Option<&[u8]>, is_delegated: bool) -> Result<Vec<u8>, GuardianError> {
    let user = calling_user.ok_or(GuardianError::NoCallingUser)?;
    if is_delegated {
        return Err(GuardianError::DelegatedCallerNotAllowed);
    }
    Ok(record_key(user))
}

/// `alert`: the user or an agent they granted. On a delegated call the host sets
/// the calling user to the grantor (`pii_did`), so an agent can only reach the
/// chat of whoever granted it.
pub fn subject_key(calling_user: Option<&[u8]>) -> Result<Vec<u8>, GuardianError> {
    calling_user.map(record_key).ok_or(GuardianError::NoCallingUser)
}

pub fn record_key(did: &[u8]) -> Vec<u8> {
    hex::encode(did).into_bytes()
}

/// Telegram chat ids are integers, negative for groups. Anything else is refused
/// so the sealed value can never smuggle extra JSON into the sendMessage body.
pub fn parse_enroll(bytes: &[u8]) -> Result<Enrollment, GuardianError> {
    let e: Enrollment = serde_json::from_slice(bytes)
        .map_err(|_| GuardianError::InvalidInput("expected {\"chat_id\": \"<telegram chat id>\"}".to_string()))?;
    let digits = e.chat_id.strip_prefix('-').unwrap_or(&e.chat_id);
    if digits.is_empty() || digits.len() > 20 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Err(GuardianError::InvalidInput("chat_id must be a Telegram chat id".to_string()));
    }
    Ok(e)
}

#[derive(Deserialize)]
struct AlertInput {
    text: String,
}

pub fn parse_alert(bytes: &[u8]) -> Result<String, GuardianError> {
    let a: AlertInput = serde_json::from_slice(bytes)
        .map_err(|_| GuardianError::InvalidInput("expected {\"text\": \"<alert message>\"}".to_string()))?;
    let chars = a.text.chars().count();
    if a.text.trim().is_empty() || chars > MAX_ALERT_CHARS {
        return Err(GuardianError::InvalidInput(format!("text must be 1..={MAX_ALERT_CHARS} characters")));
    }
    Ok(a.text)
}

/// The sendMessage call: URL (carries the bot token) and JSON body.
pub fn telegram_request(bot_token: &str, chat_id: &str, text: &str) -> (String, Vec<u8>) {
    let url = format!("https://{TELEGRAM_HOST}/bot{bot_token}/sendMessage");
    let body = serde_json::json!({ "chat_id": chat_id, "text": text, "disable_web_page_preview": true });
    (url, serde_json::to_vec(&body).unwrap_or_default())
}

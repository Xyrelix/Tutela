use tutela_guardian::logic::*;

#[test]
fn enroll_and_forget_are_self_only() {
    assert_eq!(self_only_key(Some(b"\x01\x02"), false).unwrap(), b"0102".to_vec());
    assert_eq!(self_only_key(Some(b"\x01"), true), Err(GuardianError::DelegatedCallerNotAllowed));
    assert_eq!(self_only_key(None, false), Err(GuardianError::NoCallingUser));
}

#[test]
fn alert_reaches_only_the_calling_users_record() {
    assert_eq!(subject_key(Some(b"\xab")).unwrap(), b"ab".to_vec());
    assert_eq!(subject_key(None), Err(GuardianError::NoCallingUser));
}

#[test]
fn enroll_accepts_only_telegram_chat_ids() {
    assert_eq!(parse_enroll(br#"{"chat_id":"123456789"}"#).unwrap().chat_id, "123456789");
    assert!(parse_enroll(br#"{"chat_id":"-1001234567890"}"#).is_ok());
    for bad in [r#"{"chat_id":""}"#, r#"{"chat_id":"-"}"#, r#"{"chat_id":"12a"}"#, r#"{"chat_id":"1\",\"x\":\"2"}"#, "{}", "nope"] {
        assert!(parse_enroll(bad.as_bytes()).is_err(), "accepted {bad}");
    }
}

#[test]
fn alert_text_is_bounded() {
    assert_eq!(parse_alert(br#"{"text":"risky approval"}"#).unwrap(), "risky approval");
    assert!(parse_alert(br#"{"text":"   "}"#).is_err());
    let long = format!(r#"{{"text":"{}"}}"#, "x".repeat(MAX_ALERT_CHARS + 1));
    assert!(parse_alert(long.as_bytes()).is_err());
}

#[test]
fn telegram_request_targets_send_message() {
    let (url, body) = telegram_request("T0K", "42", "hi \"there\"");
    assert_eq!(url, "https://api.telegram.org/botT0K/sendMessage");
    let v: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(v["chat_id"], "42");
    assert_eq!(v["text"], "hi \"there\"");
}

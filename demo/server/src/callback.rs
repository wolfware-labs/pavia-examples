//! `callback/request() -> bool` calls `callback/confirm(question: string) -> bool` on the
//! caller's session. A yes queues `callback/notice(text: string)` with the elapsed time.
//! The request returns true when the notification is queued. A refusal, a failed confirmation,
//! or a timeout returns false. The timeout defaults to 30 seconds and allows up to 59 seconds.

use std::ffi::OsStr;
use std::time::{Duration, Instant};

use anyhow::Context;
use pavia_server::methods::{Handler, HandlerContext, HandlerError, MethodEntry, MethodName, MethodRegistry, RegisterError};
use pavia_server::proto::data::Value;
use pavia_server::sessions::CallOptions;

const CONFIRM_DEADLINE: Duration = Duration::from_secs(30);
const REPLY_MARGIN: Duration = Duration::from_secs(1);
pub(super) const CONFIRM_DEADLINE_ENV: &str = "PAVIA_DEMO_CONFIRM_MS";
const QUESTION: &str = "May I send you a notification?";

pub(super) fn confirm_deadline(setting: Option<&OsStr>, max_deadline: Option<Duration>) -> anyhow::Result<Duration> {
  let wait = match setting {
    None => CONFIRM_DEADLINE,
    Some(setting) => {
      let text = setting
        .to_str()
        .with_context(|| format!("{CONFIRM_DEADLINE_ENV} is {setting:?}, not valid UTF-8"))?;
      let milliseconds: u64 = text
        .trim()
        .parse()
        .with_context(|| format!("{CONFIRM_DEADLINE_ENV} is {text:?}, not a whole number of milliseconds"))?;
      anyhow::ensure!(
        milliseconds > 0,
        "{CONFIRM_DEADLINE_ENV} is {text:?}, not above 0 milliseconds"
      );
      Duration::from_millis(milliseconds)
    }
  };
  if let Some(max) = max_deadline {
    let limit = max.saturating_sub(REPLY_MARGIN);
    anyhow::ensure!(
      wait <= limit,
      "{CONFIRM_DEADLINE_ENV} is {} ms, above {} ms, which leaves one second for the reply",
      wait.as_millis(),
      limit.as_millis()
    );
  }
  Ok(wait)
}

fn notice(waited: Duration) -> String {
  format!("You answered yes after {} ms.", waited.as_millis())
}

fn method(name: &str) -> MethodName {
  MethodName::parse(name).expect("a valid method name")
}

async fn request(confirm_within: Duration, context: HandlerContext, _: Vec<Value>) -> Result<Value, HandlerError> {
  let asked = Instant::now();
  let question = vec![Value::Text(QUESTION.to_owned())];
  let options = CallOptions::default().with_deadline(confirm_within);
  let answer = context.call(&method("callback/confirm"), question, options).await;
  if !matches!(answer, Ok(Value::Bool(true))) {
    return Ok(Value::Bool(false));
  }
  let told = vec![Value::Text(notice(asked.elapsed()))];
  let sent = context.notify(&method("callback/notice"), told).await;
  Ok(Value::Bool(matches!(sent, Ok(true))))
}

pub(super) fn register(methods: &mut MethodRegistry<Handler>, confirm_within: Duration) -> Result<(), RegisterError> {
  methods.register_server_method(
    "callback/request",
    MethodEntry::call(Handler::with_context(0, move |context, arguments| {
      request(confirm_within, context, arguments)
    }))
    .returns::<bool>(),
  )?;
  methods.register_client_method(
    "callback/confirm",
    MethodEntry::call(()).param::<String>("question").returns::<bool>(),
  )?;
  methods.register_client_method("callback/notice", MethodEntry::notify(()).param::<String>("text"))
}

#[cfg(test)]
mod tests {
  use std::ffi::OsStr;
  use std::num::{IntErrorKind, ParseIntError};
  use std::time::Duration;

  use super::{confirm_deadline, notice};

  #[test]
  fn waits_thirty_seconds_for_the_confirm_unless_told_otherwise() {
    assert_eq!(confirm_deadline(None, None).unwrap(), Duration::from_secs(30));
  }

  #[test]
  fn checks_the_default_wait_against_the_configured_maximum() {
    assert_eq!(
      confirm_deadline(None, Some(Duration::from_secs(31))).unwrap(),
      Duration::from_secs(30)
    );
    let error = confirm_deadline(None, Some(Duration::from_millis(30_999))).unwrap_err();
    assert_eq!(
      error.to_string(),
      "PAVIA_DEMO_CONFIRM_MS is 30000 ms, above 29999 ms, which leaves one second for the reply"
    );
  }

  #[test]
  fn accepts_the_longest_wait_the_maximum_allows() {
    assert_eq!(
      confirm_deadline(Some(OsStr::new("59000")), Some(Duration::from_secs(60))).unwrap(),
      Duration::from_millis(59_000)
    );
  }

  #[test]
  fn refuses_a_confirm_wait_that_leaves_less_than_a_second_to_reply() {
    let error = confirm_deadline(Some(OsStr::new("59001")), Some(Duration::from_secs(60))).unwrap_err();
    assert_eq!(
      error.to_string(),
      "PAVIA_DEMO_CONFIRM_MS is 59001 ms, above 59000 ms, which leaves one second for the reply"
    );
  }

  #[test]
  fn reads_the_confirm_deadline_in_milliseconds() {
    assert_eq!(
      confirm_deadline(Some(OsStr::new("2000")), None).unwrap(),
      Duration::from_secs(2)
    );
    assert_eq!(
      confirm_deadline(Some(OsStr::new(" 250 ")), None).unwrap(),
      Duration::from_millis(250)
    );
  }

  #[test]
  fn refuses_a_confirm_deadline_that_is_not_a_number() {
    for (text, kind) in [
      ("soon", IntErrorKind::InvalidDigit),
      ("", IntErrorKind::Empty),
      ("-5", IntErrorKind::InvalidDigit),
    ] {
      let error = confirm_deadline(Some(OsStr::new(text)), None).unwrap_err();
      assert_eq!(
        error.to_string(),
        format!("PAVIA_DEMO_CONFIRM_MS is {text:?}, not a whole number of milliseconds"),
        "{text:?}"
      );
      let cause = error.downcast_ref::<ParseIntError>().expect("the cause is a ParseIntError");
      assert_eq!(cause.kind(), &kind, "{text:?}");
    }
  }

  #[cfg(unix)]
  #[test]
  fn refuses_a_confirm_deadline_that_is_not_utf8() {
    use std::os::unix::ffi::OsStrExt;

    let error = confirm_deadline(Some(OsStr::from_bytes(b"\xff")), None).unwrap_err();
    assert_eq!(error.to_string(), r#"PAVIA_DEMO_CONFIRM_MS is "\xFF", not valid UTF-8"#);
  }

  #[test]
  fn refuses_a_confirm_deadline_of_zero() {
    for text in ["0", " 0 "] {
      let error = confirm_deadline(Some(OsStr::new(text)), None).unwrap_err();
      assert_eq!(
        format!("{error:#}"),
        format!("PAVIA_DEMO_CONFIRM_MS is {text:?}, not above 0 milliseconds"),
        "{text:?}"
      );
    }
  }

  #[test]
  fn tells_the_visitor_how_long_the_answer_took() {
    assert_eq!(notice(Duration::from_millis(1234)), "You answered yes after 1234 ms.");
  }
}

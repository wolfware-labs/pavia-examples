//! `lab/wait(fail: bool) -> string` replies after 3 seconds.
//! `lab/count(fail: bool) -> stream u32` sends 1 through 10, one number every 300 ms.
//! `lab/sum(fail: bool, stream u32) -> u64` returns the sum when the caller finishes sending.
//! `lab/echo(fail: bool, stream u32) -> stream u32` sends each number back as it arrives.
//!
//! Sum and echo accept at most 1000 items. An unsigned number above `u32::MAX` or a 1001st
//! item ends the call with `INVALID_ARGUMENT`. A flag or item of the wrong type gives `INTERNAL`.
//! With `fail` set, each method ends with `FAILED_PRECONDITION` and an `EndedOnRequest` item count.

use std::time::Duration;

use pavia_server::contract::Contract;
use pavia_server::methods::{
  Accepts, Handler, HandlerContext, HandlerError, MethodEntry, MethodRegistry, RegisterError, StatusError, Yields,
};
use pavia_server::proto::data::Value;
use pavia_server::proto::error::ErrorStatus;
use pavia_server::proto::registry::StatusCode;
use pavia_server::proto::stream::Shape;
use tokio::time::sleep;

use crate::invalid_argument;

const WAIT: Duration = Duration::from_secs(3);
const TICK: Duration = Duration::from_millis(300);
const COUNT: u32 = 10;
const MAX_ITEMS: u32 = 1000;

#[derive(Default)]
struct Tally {
  items: u32,
  total: u64,
}

impl Tally {
  fn take(&mut self, item: &Value) -> Result<(), HandlerError> {
    if self.items == MAX_ITEMS {
      return Err(invalid_argument(format!("at most {MAX_ITEMS} items per call")).into());
    }
    let Value::Unsigned(number) = item else {
      return Err(HandlerError::unexpected("expected an unsigned integer"));
    };
    let number = u32::try_from(*number).map_err(|_| invalid_argument(format!("items are whole numbers up to {}", u32::MAX)))?;
    self.items += 1;
    self.total += u64::from(number);
    Ok(())
  }

  fn items(&self) -> u32 {
    self.items
  }

  fn total(&self) -> u64 {
    self.total
  }
}

#[derive(Debug, Contract)]
struct EndedOnRequest {
  items: u32,
}

impl From<EndedOnRequest> for Value {
  fn from(detail: EndedOnRequest) -> Self {
    Self::Map(vec![(Self::Text("items".to_owned()), Self::Unsigned(detail.items.into()))])
  }
}

fn requested_failure(arguments: &[Value]) -> Result<bool, HandlerError> {
  let [Value::Bool(fail)] = arguments else {
    return Err(HandlerError::unexpected("expected one boolean argument"));
  };
  Ok(*fail)
}

fn ending(fail: bool, items: u32) -> Result<(), HandlerError> {
  if !fail {
    return Ok(());
  }
  let code = ErrorStatus::try_from(StatusCode::FailedPrecondition).expect("FAILED_PRECONDITION is an error status");
  let error = StatusError::new(code, "ended with an error, as the page asked");
  Err(error.with_detail(EndedOnRequest { items }.into()).into())
}

async fn wait(arguments: Vec<Value>) -> Result<Value, HandlerError> {
  let fail = requested_failure(&arguments)?;
  sleep(WAIT).await;
  ending(fail, 0)?;
  Ok(Value::Text(format!("done after {} s", WAIT.as_secs())))
}

async fn count(_: HandlerContext, mut yields: Yields, arguments: Vec<Value>) -> Result<(), HandlerError> {
  let fail = requested_failure(&arguments)?;
  for number in 1..=COUNT {
    sleep(TICK).await;
    yields.send(Value::Unsigned(number.into())).await?;
  }
  ending(fail, COUNT)
}

async fn sum(_: HandlerContext, mut accepts: Accepts, arguments: Vec<Value>) -> Result<Value, HandlerError> {
  let fail = requested_failure(&arguments)?;
  let mut tally = Tally::default();
  while let Some(item) = accepts.next().await? {
    tally.take(&item)?;
  }
  ending(fail, tally.items())?;
  Ok(Value::Unsigned(tally.total()))
}

async fn echo(_: HandlerContext, mut yields: Yields, mut accepts: Accepts, arguments: Vec<Value>) -> Result<(), HandlerError> {
  let fail = requested_failure(&arguments)?;
  let mut tally = Tally::default();
  while let Some(item) = accepts.next().await? {
    tally.take(&item)?;
    yields.send(item).await?;
  }
  ending(fail, tally.items())
}

pub(super) fn register(methods: &mut MethodRegistry<Handler>) -> Result<(), RegisterError> {
  methods.register_server_method(
    "lab/wait",
    MethodEntry::call(Handler::fallible(1, wait))
      .param::<bool>("fail")
      .returns::<String>()
      .error::<EndedOnRequest>(),
  )?;
  methods.register_server_method(
    "lab/count",
    MethodEntry::call(Handler::server_stream(1, count))
      .with_shape(Shape::ServerStream)
      .param::<bool>("fail")
      .yields::<u32>()
      .error::<EndedOnRequest>(),
  )?;
  methods.register_server_method(
    "lab/sum",
    MethodEntry::call(Handler::client_stream(1, sum))
      .with_shape(Shape::ClientStream)
      .param::<bool>("fail")
      .accepts::<u32>()
      .returns::<u64>()
      .error::<EndedOnRequest>(),
  )?;
  methods.register_server_method(
    "lab/echo",
    MethodEntry::call(Handler::bidi(1, echo))
      .with_shape(Shape::Bidirectional)
      .param::<bool>("fail")
      .accepts::<u32>()
      .yields::<u32>()
      .error::<EndedOnRequest>(),
  )
}

#[cfg(test)]
mod tests {
  use pavia_server::methods::{HandlerError, StatusError};
  use pavia_server::proto::data::Value;
  use pavia_server::proto::error::ErrorStatus;
  use pavia_server::proto::registry::StatusCode;

  use super::{EndedOnRequest, Tally, ending, requested_failure};
  use crate::invalid_argument;

  fn status(error: HandlerError) -> StatusError {
    let HandlerError::Status(error) = error else {
      panic!("expected a deliberate error");
    };
    error
  }

  #[test]
  fn sums_a_thousand_maximum_items_without_overflow() {
    let mut tally = Tally::default();
    for _ in 0..1000 {
      tally.take(&Value::Unsigned(u32::MAX.into())).unwrap();
    }
    assert_eq!(tally.items(), 1000);
    assert_eq!(tally.total(), 4_294_967_295_000);
  }

  #[test]
  fn refuses_the_next_item_without_counting_it() {
    let mut tally = Tally::default();
    for _ in 0..1000 {
      tally.take(&Value::Unsigned(2)).unwrap();
    }
    let error = tally.take(&Value::Unsigned(1)).unwrap_err();
    assert_eq!(status(error), invalid_argument("at most 1000 items per call".to_owned()));
    assert_eq!(tally.items(), 1000);
    assert_eq!(tally.total(), 2000);
  }

  #[test]
  fn refuses_an_item_past_u32() {
    let mut tally = Tally::default();
    let error = tally.take(&Value::Unsigned(u64::from(u32::MAX) + 1)).unwrap_err();
    assert_eq!(
      status(error),
      invalid_argument("items are whole numbers up to 4294967295".to_owned())
    );
    assert_eq!(tally.items(), 0);
    assert_eq!(tally.total(), 0);
  }

  #[test]
  fn rejects_an_unexpected_item_or_flag_type() {
    let item = Tally::default().take(&Value::Bool(false));
    assert!(matches!(item, Err(HandlerError::Unexpected(_))));
    assert!(matches!(
      requested_failure(&[Value::Unsigned(1)]),
      Err(HandlerError::Unexpected(_))
    ));
  }

  #[test]
  fn ends_normally_unless_asked_to_fail() {
    ending(false, 0).unwrap();
    let code = ErrorStatus::try_from(StatusCode::FailedPrecondition).unwrap();
    let expected =
      StatusError::new(code, "ended with an error, as the page asked").with_detail(EndedOnRequest { items: 3 }.into());
    assert_eq!(status(ending(true, 3).unwrap_err()), expected);
  }

  #[test]
  fn sends_only_the_item_count_in_the_detail() {
    assert_eq!(
      Value::from(EndedOnRequest { items: 7 }),
      Value::Map(vec![(Value::Text("items".to_owned()), Value::Unsigned(7))])
    );
  }
}

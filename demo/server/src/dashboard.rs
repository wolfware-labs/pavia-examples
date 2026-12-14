//! `dashboard/readings() -> stream Reading` sends a tick and a value every 300 milliseconds.
//! The value follows a triangle wave from 10 to 90 and back every 40 ticks. The stream ends
//! after 1000 readings. The dashboard can cancel earlier and receive a `CANCELLED` status.

use std::time::Duration;

use pavia_server::contract::Contract;
use pavia_server::methods::{Handler, HandlerContext, HandlerError, MethodEntry, MethodRegistry, RegisterError, Yields};
use pavia_server::proto::data::Value;
use pavia_server::proto::stream::Shape;

const TICK: Duration = Duration::from_millis(300);
const MAX_READINGS: u32 = 1000;
const WAVE_PERIOD: u32 = 40;
const WAVE_FLOOR: u32 = 10;
const WAVE_STEP: u32 = 4;

#[derive(Debug, Contract)]
#[pavia(crate = "pavia_server::contract")]
struct Reading {
  tick: u32,
  value: u32,
}

impl From<Reading> for Value {
  fn from(reading: Reading) -> Self {
    Self::Map(vec![
      (Self::Text("tick".to_owned()), Self::Unsigned(reading.tick.into())),
      (Self::Text("value".to_owned()), Self::Unsigned(reading.value.into())),
    ])
  }
}

fn reading(tick: u32) -> Value {
  let phase = tick % WAVE_PERIOD;
  let height = phase.min(WAVE_PERIOD - phase);
  Reading {
    tick,
    value: WAVE_FLOOR + height * WAVE_STEP,
  }
  .into()
}

async fn readings(_: HandlerContext, mut yields: Yields, _: Vec<Value>) -> Result<(), HandlerError> {
  let mut ticker = tokio::time::interval(TICK);
  for tick in 0..MAX_READINGS {
    ticker.tick().await;
    yields.send(reading(tick)).await?;
  }
  Ok(())
}

pub(super) fn register(methods: &mut MethodRegistry<Handler>) -> Result<(), RegisterError> {
  methods.register_server_method(
    "dashboard/readings",
    MethodEntry::call(Handler::server_stream(0, readings))
      .with_shape(Shape::ServerStream)
      .yields::<Reading>(),
  )
}

#[cfg(test)]
mod tests {
  use pavia_server::proto::data::Value;

  use super::{MAX_READINGS, reading};
  use crate::tests::text;

  fn expected_reading(tick: u64, value: u64) -> Value {
    Value::Map(vec![
      (text("tick"), Value::Unsigned(tick)),
      (text("value"), Value::Unsigned(value)),
    ])
  }

  #[test]
  fn starts_the_wave_at_its_floor() {
    assert_eq!(reading(0), expected_reading(0, 10));
  }

  #[test]
  fn raises_the_wave_with_each_tick() {
    assert_eq!(reading(1), expected_reading(1, 14));
    assert_eq!(reading(20), expected_reading(20, 90));
  }

  #[test]
  fn brings_the_wave_back_down_after_its_peak() {
    assert_eq!(reading(21), expected_reading(21, 86));
    assert_eq!(reading(40), expected_reading(40, 10));
  }

  #[test]
  fn keeps_every_reading_between_ten_and_ninety() {
    for tick in 0..MAX_READINGS {
      let Value::Map(fields) = reading(tick) else {
        panic!("a reading is a map");
      };
      let [_, (_, Value::Unsigned(value))] = fields.as_slice() else {
        panic!("a reading has a tick and a value");
      };
      assert!((10..=90).contains(value), "tick {tick}: {value}");
    }
  }

  #[test]
  fn ends_after_a_thousand_readings() {
    assert_eq!(MAX_READINGS, 1000);
    assert_eq!(reading(MAX_READINGS - 1), expected_reading(999, 14));
  }
}

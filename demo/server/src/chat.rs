//! `chat/echo(stream string) -> stream string` echoes each incoming line on the same call.
//! The stream ends when the caller finishes sending. A line longer than 500 characters ends
//! the call with `INVALID_ARGUMENT`.

use pavia_server::methods::{
  Accepts, Handler, HandlerContext, HandlerError, MethodEntry, MethodRegistry, RegisterError, Yields,
};
use pavia_server::proto::data::Value;
use pavia_server::proto::stream::Shape;

use crate::invalid_argument;

const MAX_LINE_CHARS: usize = 500;

fn check_line(line: &str) -> Result<(), HandlerError> {
  if line.chars().nth(MAX_LINE_CHARS).is_some() {
    return Err(invalid_argument(format!("the line is longer than {MAX_LINE_CHARS} characters")).into());
  }
  Ok(())
}

async fn echo(_: HandlerContext, mut yields: Yields, mut accepts: Accepts, _: Vec<Value>) -> Result<(), HandlerError> {
  while let Some(item) = accepts.next().await? {
    let Value::Text(line) = &item else {
      return Err(HandlerError::unexpected("chat/echo takes strings"));
    };
    check_line(line)?;
    yields.send(item).await?;
  }
  Ok(())
}

pub(super) fn register(methods: &mut MethodRegistry<Handler>) -> Result<(), RegisterError> {
  methods.register_server_method(
    "chat/echo",
    MethodEntry::call(Handler::bidi(0, echo))
      .with_shape(Shape::Bidirectional)
      .accepts::<String>()
      .yields::<String>(),
  )
}

#[cfg(test)]
mod tests {
  use super::check_line;
  use crate::invalid_argument;
  use crate::tests::status;

  #[test]
  fn admits_a_line_of_five_hundred_characters() {
    for character in ["a", "é"] {
      assert!(check_line(&character.repeat(500)).is_ok(), "{character}");
    }
  }

  #[test]
  fn refuses_a_line_of_five_hundred_and_one_characters() {
    for character in ["a", "é"] {
      let error = status(check_line(&character.repeat(501)).unwrap_err());
      assert_eq!(
        error,
        invalid_argument("the line is longer than 500 characters".to_owned()),
        "{character}"
      );
    }
  }

  #[test]
  fn admits_an_empty_line() {
    assert!(check_line("").is_ok());
  }
}

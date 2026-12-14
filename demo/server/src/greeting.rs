//! `greeting/hello(name: string) -> string` trims the name and replies with `Hello, <name>!`.
//! An empty name or one longer than 40 characters returns `INVALID_ARGUMENT`. The typed
//! `NameError` detail lets the greeting panel explain which limit the name hit.

use pavia_server::contract::Contract;
use pavia_server::methods::{Handler, HandlerError, MethodEntry, MethodRegistry, RegisterError};
use pavia_server::proto::data::Value;

use crate::invalid_argument;

const MAX_NAME_CHARS: u32 = 40;

#[derive(Debug, Contract)]
#[pavia(crate = "pavia_server::contract")]
enum NameError {
  Empty,
  TooLong { max: u32 },
}

fn check_name(name: &str) -> Result<&str, NameError> {
  let name = name.trim();
  if name.is_empty() {
    return Err(NameError::Empty);
  }
  if name.chars().nth(MAX_NAME_CHARS as usize).is_some() {
    return Err(NameError::TooLong { max: MAX_NAME_CHARS });
  }
  Ok(name)
}

impl From<NameError> for Value {
  fn from(error: NameError) -> Self {
    match error {
      NameError::Empty => Self::Text("Empty".to_owned()),
      NameError::TooLong { max } => Self::Map(vec![(
        Self::Text("TooLong".to_owned()),
        Self::Map(vec![(Self::Text("max".to_owned()), Self::Unsigned(max.into()))]),
      )]),
    }
  }
}

fn refusal(error: NameError) -> HandlerError {
  let message = match error {
    NameError::Empty => "the name is empty".to_owned(),
    NameError::TooLong { max } => format!("the name is longer than {max} characters"),
  };
  invalid_argument(message).with_detail(error.into()).into()
}

async fn hello(arguments: Vec<Value>) -> Result<Value, HandlerError> {
  let [Value::Text(name)] = arguments.as_slice() else {
    return Err(HandlerError::unexpected("greeting/hello takes one string"));
  };
  let name = check_name(name).map_err(refusal)?;
  Ok(Value::Text(format!("Hello, {name}!")))
}

pub(super) fn register(methods: &mut MethodRegistry<Handler>) -> Result<(), RegisterError> {
  methods.register_server_method(
    "greeting/hello",
    MethodEntry::call(Handler::fallible(1, hello))
      .param::<String>("name")
      .returns::<String>()
      .error::<NameError>(),
  )
}

#[cfg(test)]
mod tests {
  use pavia_server::proto::data::Value;

  use super::{NameError, check_name, hello, refusal};
  use crate::invalid_argument;
  use crate::tests::{status, text};

  #[test]
  fn trims_a_name() {
    assert_eq!(check_name("  Ana ").unwrap(), "Ana");
  }

  #[test]
  fn refuses_a_name_of_only_whitespace() {
    for name in ["", " ", "\t \n"] {
      assert!(matches!(check_name(name), Err(NameError::Empty)), "{name:?}");
    }
  }

  #[test]
  fn admits_forty_characters_and_refuses_forty_one() {
    for character in ["a", "é"] {
      assert_eq!(
        check_name(&character.repeat(40)).unwrap(),
        character.repeat(40),
        "{character}"
      );
      assert!(
        matches!(check_name(&character.repeat(41)), Err(NameError::TooLong { max: 40 })),
        "{character}"
      );
    }
  }

  #[test]
  fn counts_the_characters_of_the_trimmed_name() {
    assert!(check_name(&format!("  {}  ", "é".repeat(40))).is_ok());
  }

  #[test]
  fn writes_a_unit_variant_as_its_name() {
    assert_eq!(Value::from(NameError::Empty), text("Empty"));
  }

  #[test]
  fn writes_a_struct_variant_as_a_single_entry_map() {
    let expected = Value::Map(vec![(text("TooLong"), Value::Map(vec![(text("max"), Value::Unsigned(40))]))]);
    assert_eq!(Value::from(NameError::TooLong { max: 40 }), expected);
  }

  #[test]
  fn refuses_an_empty_name_with_its_variant_as_the_detail() {
    assert_eq!(
      status(refusal(NameError::Empty)),
      invalid_argument("the name is empty".to_owned()).with_detail(text("Empty"))
    );
  }

  #[test]
  fn refuses_a_long_name_with_the_limit_as_the_detail() {
    let detail = Value::Map(vec![(text("TooLong"), Value::Map(vec![(text("max"), Value::Unsigned(40))]))]);
    assert_eq!(
      status(refusal(NameError::TooLong { max: 40 })),
      invalid_argument("the name is longer than 40 characters".to_owned()).with_detail(detail)
    );
  }

  #[tokio::test]
  async fn greets_a_name() {
    assert_eq!(hello(vec![text("Ana")]).await.unwrap(), text("Hello, Ana!"));
  }

  #[tokio::test]
  async fn greets_the_trimmed_name() {
    assert_eq!(hello(vec![text("  Ana ")]).await.unwrap(), text("Hello, Ana!"));
  }

  #[tokio::test]
  async fn refuses_to_greet_nobody() {
    let error = status(hello(vec![text(" ")]).await.unwrap_err());
    assert_eq!(error, status(refusal(NameError::Empty)));
  }
}

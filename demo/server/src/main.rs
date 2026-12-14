//! The WebSocket server for the four panels in `demo/web`. Run `./run.sh` from the repository root
//! to start the server and the page together. The server binds to a free port on `127.0.0.1` and
//! prints `listening ws://127.0.0.1:<port>/rt` for the launcher to use as its proxy target.
//!
//! `PAVIA_DEMO_CONFIRM_MS` sets the callback confirmation timeout in milliseconds. It defaults to
//! 30000. An empty value, zero, or anything other than a positive whole number stops startup.

mod callback;
mod chat;
mod dashboard;
mod greeting;

use std::sync::Arc;
use std::time::Duration;

use pavia_server::auth::{AllowAll, Permissive};
use pavia_server::methods::{Handler, MethodRegistry, StatusError};
use pavia_server::proto::error::ErrorStatus;
use pavia_server::proto::registry::StatusCode;
use pavia_server::proto::session::Config as SessionConfig;
use pavia_server::session;
use pavia_server::sessions::Registry;
use pavia_server::websocket::{Config, Endpoint, Transport};
use tokio::net::TcpListener;

fn invalid_argument(message: String) -> StatusError {
  let invalid = ErrorStatus::try_from(StatusCode::InvalidArgument).expect("INVALID_ARGUMENT is an error status");
  StatusError::new(invalid, message)
}

fn methods(confirm_within: Duration) -> anyhow::Result<MethodRegistry<Handler>> {
  let mut methods = MethodRegistry::new();
  greeting::register(&mut methods)?;
  dashboard::register(&mut methods)?;
  chat::register(&mut methods)?;
  callback::register(&mut methods, confirm_within)?;
  Ok(methods)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
  let config = SessionConfig::default().validate()?;
  let confirm_within = callback::confirm_deadline(std::env::var(callback::CONFIRM_DEADLINE_ENV).ok().as_deref())?;
  let methods = Arc::new(methods(confirm_within)?);
  let sessions = Arc::new(Registry::new());
  let endpoint = Endpoint::new(Config::new("/rt", &config), move |transport: Transport| {
    let methods = Arc::clone(&methods);
    let sessions = Arc::clone(&sessions);
    async move {
      session::run(transport, &sessions, &methods, &Permissive, &Arc::new(AllowAll)).await;
    }
  });
  let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
  println!("listening ws://{}/rt", listener.local_addr()?);
  endpoint.serve(listener).await?;
  Ok(())
}

#[cfg(test)]
mod tests {
  use std::env;
  use std::fs;
  use std::path::Path;

  use pavia_codegen::typescript::{Naming, generate_with};
  use pavia_server::contract::manifest::Manifest;
  use pavia_server::manifest;
  use pavia_server::methods::{HandlerError, StatusError};
  use pavia_server::proto::data::Value;

  fn rendered_manifest() -> String {
    let methods = super::methods(super::callback::confirm_deadline(None).unwrap()).unwrap();
    manifest::render("demo", &methods).unwrap()
  }

  fn check_committed(relative: &str, generated: &str, update: &str) {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(relative);
    if env::var(update).as_deref() == Ok("1") {
      fs::write(&path, generated).unwrap();
    }
    let hint = format!("regenerate {relative} with {update}=1 cargo test");
    let committed = fs::read_to_string(&path).unwrap_or_else(|error| panic!("{hint}: {error}"));
    assert!(committed == generated, "{hint}");
  }

  #[test]
  fn keeps_the_committed_manifest_current() {
    check_committed("manifest.json", &rendered_manifest(), "PAVIA_UPDATE_MANIFEST");
  }

  #[test]
  fn keeps_the_committed_contract_current() {
    let manifest = Manifest::read(&rendered_manifest()).unwrap();
    let contract = generate_with(&manifest, Naming::Identity).unwrap();
    check_committed("../web/src/contract.ts", &contract, "PAVIA_UPDATE_GENERATED");
  }

  pub(super) fn status(error: HandlerError) -> StatusError {
    let HandlerError::Status(error) = error else {
      panic!("expected a deliberate error");
    };
    error
  }

  pub(super) fn text(value: &str) -> Value {
    Value::Text(value.to_owned())
  }
}

//! Run `./run.sh lab` from the repository root to start the Protocol lab server and page.
//! The server binds to a free port on `127.0.0.1` and prints `listening ws://127.0.0.1:<port>/rt`.
//! The launcher reads that line to set the page's WebSocket proxy target.

mod lab;

use std::sync::Arc;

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

fn methods() -> anyhow::Result<MethodRegistry<Handler>> {
  let mut methods = MethodRegistry::new();
  lab::register(&mut methods)?;
  Ok(methods)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
  let config = SessionConfig::default().validate()?;
  let methods = Arc::new(methods()?);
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
  use std::path::Path;

  use examples_contract_check::keep_current;
  use pavia_codegen::typescript::{Naming, generate_with};
  use pavia_server::contract::manifest::Manifest;
  use pavia_server::manifest;

  fn rendered_manifest() -> String {
    let methods = super::methods().unwrap();
    manifest::render("lab", &methods).unwrap()
  }

  #[test]
  fn keeps_the_committed_manifest_current() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("manifest.json");
    keep_current(&path, &rendered_manifest(), "PAVIA_UPDATE_MANIFEST");
  }

  #[test]
  fn keeps_the_committed_contract_current() {
    let manifest = Manifest::read(&rendered_manifest()).unwrap();
    let contract = generate_with(&manifest, Naming::Identity).unwrap();
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../web/src/contract.ts");
    keep_current(&path, &contract, "PAVIA_UPDATE_GENERATED");
  }
}

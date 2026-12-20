//! Check the loopback bind even with an external `PAVIA_ADDR`. Under the default maximum,
//! the server starts with `PAVIA_DEMO_CONFIRM_MS` set to 59000 and rejects 59001 and non-UTF-8 values.

use std::io::{BufRead, BufReader};
use std::net::{Ipv4Addr, SocketAddrV4, TcpStream};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

#[test]
fn listens_on_localhost_even_with_an_external_address_in_the_environment() -> Result<(), String> {
  let mut command = Command::new(env!("CARGO_BIN_EXE_pavia-demo-server"));
  command.env("PAVIA_ADDR", "192.0.2.1:0").env_remove("PAVIA_DEMO_CONFIRM_MS");
  connect_to_server(command)
}

#[test]
fn starts_with_the_longest_confirm_wait_the_default_maximum_allows() -> Result<(), String> {
  let mut command = Command::new(env!("CARGO_BIN_EXE_pavia-demo-server"));
  command.env("PAVIA_DEMO_CONFIRM_MS", "59000");
  connect_to_server(command)
}

fn connect_to_server(mut command: Command) -> Result<(), String> {
  let mut server = command.stdout(Stdio::piped()).spawn().unwrap();
  let stdout = server.stdout.take().unwrap();
  let (sender, receiver) = mpsc::channel();
  let reader = thread::spawn(move || {
    let mut line = String::new();
    let read = BufReader::new(stdout).read_line(&mut line).map(|_| line);
    let _ = sender.send(read);
  });
  let result = receiver.recv_timeout(Duration::from_secs(10));
  let connection = result.as_ref().ok().and_then(|line| {
    let address: SocketAddrV4 = line
      .as_ref()
      .ok()?
      .trim_end()
      .strip_prefix("listening ws://")?
      .strip_suffix("/rt")?
      .parse()
      .ok()?;
    if *address.ip() != Ipv4Addr::LOCALHOST || address.port() == 0 {
      return None;
    }
    TcpStream::connect_timeout(&address.into(), Duration::from_secs(1)).ok()
  });
  let _ = server.kill();
  server.wait().unwrap();
  reader.join().unwrap();
  connection
    .map(|_| ())
    .ok_or_else(|| format!("expected a listening loopback endpoint, got {result:?}"))
}

fn startup_error(setting: impl AsRef<std::ffi::OsStr>) -> String {
  use std::time::Instant;

  let mut server = Command::new(env!("CARGO_BIN_EXE_pavia-demo-server"))
    .env("PAVIA_DEMO_CONFIRM_MS", setting)
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .spawn()
    .unwrap();
  let deadline = Instant::now() + Duration::from_secs(5);
  while server.try_wait().unwrap().is_none() && Instant::now() < deadline {
    thread::sleep(Duration::from_millis(10));
  }
  if server.try_wait().unwrap().is_none() {
    server.kill().unwrap();
  }
  let output = server.wait_with_output().unwrap();
  assert_eq!(
    output.status.code(),
    Some(1),
    "server stdout: {}",
    String::from_utf8_lossy(&output.stdout)
  );
  String::from_utf8(output.stderr).unwrap()
}

#[test]
fn refuses_a_confirm_wait_that_leaves_less_than_a_second_to_reply() {
  let stderr = startup_error("59001");
  assert!(
    stderr.contains("PAVIA_DEMO_CONFIRM_MS is 59001 ms, above 59000 ms, which leaves one second for the reply"),
    "{stderr}"
  );
}

#[cfg(unix)]
#[test]
fn rejects_a_non_utf8_confirm_deadline_at_startup() {
  use std::ffi::OsStr;
  use std::os::unix::ffi::OsStrExt;

  let stderr = startup_error(OsStr::from_bytes(b"\xff"));
  assert!(
    stderr.contains(r#"PAVIA_DEMO_CONFIRM_MS is "\xFF", not valid UTF-8"#),
    "{stderr}"
  );
}

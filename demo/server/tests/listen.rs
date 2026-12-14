use std::io::{BufRead, BufReader};
use std::net::{Ipv4Addr, SocketAddrV4, TcpStream};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

#[test]
fn listens_on_localhost_even_with_an_external_address_in_the_environment() {
  let mut server = Command::new(env!("CARGO_BIN_EXE_pavia-demo-server"))
    .env("PAVIA_ADDR", "192.0.2.1:0")
    .env_remove("PAVIA_DEMO_CONFIRM_MS")
    .stdout(Stdio::piped())
    .spawn()
    .unwrap();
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
  assert!(connection.is_some(), "expected a listening loopback endpoint, got {result:?}");
}

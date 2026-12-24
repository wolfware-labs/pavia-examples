//! Start the lab binary on loopback and check the handshake, count stream and two-way echo over WebSocket.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader};
use std::net::{Ipv4Addr, SocketAddrV4};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use pavia_server::proto::data::{Codec, DataLimits, Value, decode, encode};
use pavia_server::proto::frame::{FrameType, key};
use pavia_server::proto::registry::StatusCode;
use pavia_server::websocket::SUBPROTOCOL;
use tokio::net::TcpStream;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::SEC_WEBSOCKET_PROTOCOL;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

const EXPECT_WITHIN: Duration = Duration::from_secs(10);
const CALL_STREAM: u8 = 2;

struct Server(Child);

impl Drop for Server {
  fn drop(&mut self) {
    let _ = self.0.kill();
    let _ = self.0.wait();
  }
}

fn start() -> (Server, SocketAddrV4) {
  let mut server = Server(
    Command::new(env!("CARGO_BIN_EXE_pavia-lab-server"))
      .stdout(Stdio::piped())
      .spawn()
      .unwrap(),
  );
  let stdout = server.0.stdout.take().unwrap();
  let (sender, receiver) = mpsc::channel();
  let reader = thread::spawn(move || {
    let mut line = String::new();
    let read = BufReader::new(stdout).read_line(&mut line).map(|_| line);
    let _ = sender.send(read);
  });
  let line = receiver.recv_timeout(EXPECT_WITHIN).unwrap().unwrap();
  reader.join().unwrap();
  let address: SocketAddrV4 = line
    .trim_end()
    .strip_prefix("listening ws://")
    .and_then(|rest| rest.strip_suffix("/rt"))
    .unwrap_or_else(|| panic!("expected a listening address, got {line:?}"))
    .parse()
    .unwrap();
  assert_eq!(*address.ip(), Ipv4Addr::LOCALHOST);
  assert_ne!(address.port(), 0);
  (server, address)
}

fn frame(stream: u8, kind: FrameType, header: Vec<(u64, Value)>, data: Option<Value>) -> Message {
  let mut payload = vec![0];
  if !header.is_empty() {
    let fields = header.into_iter().map(|(key, value)| (Value::Unsigned(key), value)).collect();
    encode(&Value::Map(fields), Codec::Cbor, &mut payload).unwrap();
    payload[0] = u8::try_from(payload.len() - 1).unwrap();
  }
  if let Some(value) = data {
    encode(&value, Codec::Cbor, &mut payload).unwrap();
  }
  assert!(stream < 64 && payload.len() < 64);
  let mut bytes = vec![stream, kind.into(), 0, payload.len() as u8];
  bytes.extend(payload);
  Message::binary(bytes)
}

fn varint(bytes: &mut &[u8]) -> u64 {
  let first = *bytes.split_off_first().unwrap();
  let width = 1 << (first >> 6);
  let rest = bytes.split_off(..width - 1).unwrap();
  rest
    .iter()
    .fold(u64::from(first & 63), |value, byte| (value << 8) | u64::from(*byte))
}

struct Frame {
  stream: u64,
  kind: FrameType,
  header: Vec<u8>,
  data: Vec<u8>,
}

fn split(mut bytes: &[u8], pending: &mut VecDeque<Frame>) {
  while !bytes.is_empty() {
    let stream = varint(&mut bytes);
    let kind = FrameType::try_from(*bytes.split_off_first().unwrap()).unwrap();
    assert_eq!(bytes.split_off_first(), Some(&0));
    let length = usize::try_from(varint(&mut bytes)).unwrap();
    let mut payload = bytes.split_off(..length).unwrap();
    let header = usize::try_from(varint(&mut payload)).unwrap();
    let (header, data) = payload.split_at(header);
    if kind != FrameType::Credit {
      pending.push_back(Frame {
        stream,
        kind,
        header: header.to_vec(),
        data: data.to_vec(),
      });
    }
  }
}

struct Lab {
  socket: WebSocketStream<MaybeTlsStream<TcpStream>>,
  pending: VecDeque<Frame>,
  _server: Server,
}

impl Lab {
  async fn connect() -> Self {
    let (server, address) = start();
    let mut request = format!("ws://{address}/rt").into_client_request().unwrap();
    request
      .headers_mut()
      .insert(SEC_WEBSOCKET_PROTOCOL, SUBPROTOCOL.parse().unwrap());
    let (socket, response) = timeout(EXPECT_WITHIN, connect_async(request)).await.unwrap().unwrap();
    assert_eq!(response.headers()[SEC_WEBSOCKET_PROTOCOL], SUBPROTOCOL);
    let mut lab = Self {
      socket,
      pending: VecDeque::new(),
      _server: server,
    };
    let hello = vec![
      (key::VERSIONS, Value::Array(vec![Value::Unsigned(1)])),
      (key::CODECS, Value::Array(vec![Value::Text("cbor".into())])),
      (key::CAPS, Value::Array(vec![Value::Text("streams".into())])),
    ];
    lab.send(frame(0, FrameType::Hello, hello, None)).await;
    lab
  }

  async fn send(&mut self, message: Message) {
    timeout(EXPECT_WITHIN, self.socket.send(message)).await.unwrap().unwrap();
  }

  async fn expect(&mut self, stream: u8, kind: FrameType, data: Option<Value>) -> Frame {
    while self.pending.is_empty() {
      let message = timeout(EXPECT_WITHIN, self.socket.next())
        .await
        .unwrap()
        .expect("socket closed")
        .unwrap();
      let Message::Binary(bytes) = message else {
        panic!("expected a binary message, got {message:?}");
      };
      split(&bytes, &mut self.pending);
    }
    let frame = self.pending.pop_front().unwrap();
    assert_eq!(
      (frame.stream, frame.kind),
      (u64::from(stream), kind),
      "data {:02x?}",
      frame.data
    );
    let value = (!frame.data.is_empty()).then(|| decode(&frame.data, Codec::Cbor, &DataLimits::peer()).unwrap());
    assert_eq!(value, data);
    frame
  }

  async fn call(method: &str, shape: u64, deadline_ms: Option<u64>) -> Self {
    let mut lab = Self::connect().await;
    lab.expect(0, FrameType::Welcome, None).await;
    let mut header = vec![
      (key::METHOD, Value::Text(method.into())),
      (key::SHAPE, Value::Unsigned(shape)),
    ];
    if let Some(ms) = deadline_ms {
      header.push((key::DEADLINE, Value::Unsigned(ms)));
    }
    let arguments = Value::Array(vec![Value::Bool(false)]);
    lab.send(frame(CALL_STREAM, FrameType::Call, header, Some(arguments))).await;
    lab
  }
}

#[tokio::test]
async fn prints_its_loopback_address_and_welcomes_a_session() {
  let mut lab = Lab::connect().await;
  lab.expect(0, FrameType::Welcome, None).await;
}

#[tokio::test]
async fn expires_a_unary_call_without_a_client_cancel() {
  let mut lab = Lab::call("lab/wait", 0, Some(100)).await;
  let error = lab.expect(CALL_STREAM, FrameType::Error, None).await;
  let Value::Map(fields) = decode(&error.header, Codec::Cbor, &DataLimits::peer()).unwrap() else {
    panic!("expected an ERROR header map");
  };
  let code = Value::Unsigned(StatusCode::DeadlineExceeded.into());
  assert!(fields.contains(&(Value::Unsigned(key::CODE), code)), "{fields:?}");
  assert!(
    !fields.iter().any(|(field, _)| *field == Value::Unsigned(key::NX)),
    "{fields:?}"
  );
}

#[tokio::test]
async fn counts_to_ten_then_ends_the_stream() {
  let mut lab = Lab::call("lab/count", 1, None).await;
  for item in 1..=10 {
    lab.expect(CALL_STREAM, FrameType::Item, Some(Value::Unsigned(item))).await;
  }
  lab.expect(CALL_STREAM, FrameType::End, None).await;
}

#[tokio::test]
async fn echoes_each_item_until_the_page_ends() {
  let mut lab = Lab::call("lab/echo", 3, None).await;
  for item in 1..=3 {
    lab
      .send(frame(CALL_STREAM, FrameType::Item, vec![], Some(Value::Unsigned(item))))
      .await;
    lab.expect(CALL_STREAM, FrameType::Item, Some(Value::Unsigned(item))).await;
  }
  lab.send(frame(CALL_STREAM, FrameType::End, vec![], None)).await;
  lab.expect(CALL_STREAM, FrameType::End, None).await;
}

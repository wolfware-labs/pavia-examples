use std::env;
use std::fs;
use std::path::Path;
use std::process::{self, Command};

use examples_contract_check::keep_current;

const UPDATE: &str = "UPDATE_TEST_CONTRACT";

#[test]
fn only_one_replaces_a_stale_file() {
  let file = |pid: u32| Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("contract-{pid}.ts"));
  if let Ok(pid) = env::var("TEST_CONTRACT_PARENT") {
    keep_current(&file(pid.parse().unwrap()), "new", UPDATE);
    return;
  }

  let path = file(process::id());
  for value in [None, Some("true"), Some("1")] {
    fs::write(&path, "old").unwrap();
    let mut child = Command::new(env::current_exe().unwrap());
    child.args(["--exact", "only_one_replaces_a_stale_file", "--nocapture"]);
    child
      .env("TEST_CONTRACT_PARENT", process::id().to_string())
      .env_remove(UPDATE);
    if let Some(value) = value {
      child.env(UPDATE, value);
    }
    let output = child.output().unwrap();
    let contents = fs::read_to_string(&path).unwrap();
    if value == Some("1") {
      assert!(output.status.success());
      assert_eq!(contents, "new");
    } else {
      assert!(!output.status.success());
      let hint = format!("regenerate {} with {UPDATE}=1 cargo test", path.display());
      assert!(String::from_utf8_lossy(&output.stderr).contains(&hint));
      assert_eq!(contents, "old");
    }
  }
  fs::remove_file(path).unwrap();
}

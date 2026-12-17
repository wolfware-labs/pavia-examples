//! `keep_current` checks an app's committed manifest or TypeScript client against freshly
//! generated text. Set the named environment variable to `1` to rewrite the file before checking it.

use std::env;
use std::fs;
use std::path::Path;

/// Check a generated file, replacing it first when the named environment variable is `1`.
pub fn keep_current(path: &Path, generated: &str, update: &str) {
  let hint = format!("regenerate {} with {update}=1 cargo test", path.display());
  if env::var(update).as_deref() == Ok("1") {
    fs::write(path, generated).unwrap_or_else(|error| panic!("{hint}: {error}"));
  }
  let committed = fs::read_to_string(path).unwrap_or_else(|error| panic!("{hint}: {error}"));
  assert!(committed == generated, "{hint}");
}

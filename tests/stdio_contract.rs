use serde_json::{Value, json};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

#[test]
fn stdio_client_lists_tools_reads_a_file_and_disconnects() {
    let workspace = tempfile::tempdir().unwrap();
    let path = workspace.path().join("sample.txt");
    fs::write(&path, "stdio fixture contents\n").unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_fastctx-mcp"))
        .current_dir(workspace.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let mut stdout = BufReader::new(child.stdout.take().unwrap());

    thread::scope(|scope| {
        scope.spawn(move || {
            let init = request(
                &mut stdin,
                &mut stdout,
                1,
                "initialize",
                json!({
                    "protocolVersion": "2025-06-18",
                    "capabilities": {},
                    "clientInfo": {"name": "contract-test", "version": "1.0"}
                }),
            );
            assert!(init["capabilities"]["tools"].is_object(), "{init}");
            let initialized = json!({"jsonrpc": "2.0", "method": "notifications/initialized"});
            writeln!(stdin, "{initialized}").unwrap();

            let list = request(&mut stdin, &mut stdout, 2, "tools/list", json!({}));
            assert!(
                list["tools"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|tool| tool["name"] == "inspect_local_file"),
                "{list}"
            );
            let read = request(
                &mut stdin,
                &mut stdout,
                3,
                "tools/call",
                json!({"name": "inspect_local_file", "arguments": {"file_path": path}}),
            );
            assert_ne!(read["isError"], true, "{read}");
            assert!(
                read["content"][0]["text"]
                    .as_str()
                    .unwrap()
                    .contains("stdio fixture contents"),
                "{read}"
            );
            // Dropping stdin signals the client disconnect to the server.
        });

        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            if let Some(status) = child.try_wait().unwrap() {
                assert!(status.success(), "fastctx-mcp exited with {status}");
                break;
            }
            if Instant::now() >= deadline {
                child.kill().unwrap();
                child.wait().unwrap();
                panic!("fastctx-mcp did not finish the stdio exchange and exit");
            }
            thread::sleep(Duration::from_millis(20));
        }
    });
}

fn request(
    stdin: &mut impl Write,
    stdout: &mut impl BufRead,
    id: u64,
    method: &str,
    params: Value,
) -> Value {
    let message = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params});
    writeln!(stdin, "{message}").unwrap();
    let mut line = String::new();
    stdout.read_line(&mut line).unwrap();
    let response: Value = serde_json::from_str(&line).unwrap();
    assert_eq!(response["id"], id, "{response}");
    assert!(response.get("error").is_none(), "{response}");
    response["result"].clone()
}

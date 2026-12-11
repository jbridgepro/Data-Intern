//! Loopback HTTP redirect listener for native OAuth PKCE flows.
//!
//! Binds `127.0.0.1` on a preferred port (e.g. 1455 for ChatGPT) or an ephemeral port,
//! waits for the browser redirect with `code` and `state`, and serves a clean HTML response.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallbackParams {
    pub path: String,
    pub query: HashMap<String, String>,
}

#[derive(Debug)]
pub enum RedirectOutcome {
    Received(CallbackParams),
    Cancelled,
    TimedOut,
    Failed(String),
}

pub struct LoopbackListener {
    listener: TcpListener,
    pub port: u16,
}

impl LoopbackListener {
    /// Bind on `127.0.0.1:preferred_port`, or fall back to `127.0.0.1:0` if `allow_fallback` is true.
    pub fn bind(preferred_port: Option<u16>, allow_fallback: bool) -> Result<Self, String> {
        if let Some(port) = preferred_port {
            let addr = SocketAddr::from(([127, 0, 0, 1], port));
            match TcpListener::bind(addr) {
                Ok(listener) => {
                    listener
                        .set_nonblocking(true)
                        .map_err(|e| format!("Failed to set nonblocking: {e}"))?;
                    let actual_port = listener
                        .local_addr()
                        .map_err(|e| format!("Failed to read local addr: {e}"))?
                        .port();
                    return Ok(Self {
                        listener,
                        port: actual_port,
                    });
                }
                Err(err) if !allow_fallback => {
                    return Err(format!("Port {port} is unavailable: {err}"));
                }
                Err(_) => {}
            }
        }

        let addr = SocketAddr::from(([127, 0, 0, 1], 0));
        let listener =
            TcpListener::bind(addr).map_err(|e| format!("Failed to bind loopback port: {e}"))?;
        listener
            .set_nonblocking(true)
            .map_err(|e| format!("Failed to set nonblocking: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("Failed to read local addr: {e}"))?
            .port();
        Ok(Self { listener, port })
    }

    /// Wait for a single OAuth callback request matching `expected_path`, or until cancelled/timed out.
    pub fn wait_for_callback(
        &self,
        expected_path: &str,
        timeout: Duration,
        cancelled: &Arc<AtomicBool>,
        done_html: &str,
        error_html: &str,
    ) -> RedirectOutcome {
        let deadline = Instant::now() + timeout;

        loop {
            if cancelled.load(Ordering::SeqCst) {
                return RedirectOutcome::Cancelled;
            }
            if Instant::now() >= deadline {
                return RedirectOutcome::TimedOut;
            }

            match self.listener.accept() {
                Ok((mut stream, _)) => {
                    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                    let mut buf = [0u8; 8192];
                    let n = match stream.read(&mut buf) {
                        Ok(n) if n > 0 => n,
                        _ => continue,
                    };
                    let request = String::from_utf8_lossy(&buf[..n]);
                    let Some(first_line) = request.lines().next() else {
                        continue;
                    };

                    if let Some(params) = parse_request_line(first_line) {
                        if params.path == expected_path {
                            let has_error = params.query.contains_key("error");
                            let body = if has_error { error_html } else { done_html };
                            let response = format!(
                                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                body.len(),
                                body
                            );
                            let _ = stream.write_all(response.as_bytes());
                            let _ = stream.flush();
                            return RedirectOutcome::Received(params);
                        }
                    }

                    // Ignore favicon or unrelated requests on the loopback port.
                    let not_found = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(not_found.as_bytes());
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(75));
                }
                Err(e) => {
                    return RedirectOutcome::Failed(format!("Loopback accept error: {e}"));
                }
            }
        }
    }
}

/// Parse an HTTP request line such as `GET /auth/callback?code=abc&state=xyz HTTP/1.1`.
pub fn parse_request_line(line: &str) -> Option<CallbackParams> {
    let mut parts = line.split_whitespace();
    let method = parts.next()?;
    if method != "GET" {
        return None;
    }
    let target = parts.next()?;
    let full = format!("http://127.0.0.1{target}");
    let parsed = url::Url::parse(&full).ok()?;
    let path = parsed.path().to_string();
    let query = parsed
        .query_pairs()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    Some(CallbackParams { path, query })
}

pub fn render_result_page(heading: &str, lines: &[&str], is_error: bool) -> String {
    let accent = if is_error { "#dc2626" } else { "#2563eb" };
    let paragraphs: String = lines
        .iter()
        .map(|l| format!("<p style=\"margin:8px 0;color:#475569;font-size:15px;\">{l}</p>"))
        .collect();
    format!(
        r#"<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>{heading}</title></head>
<body style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;">
  <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;padding:32px 36px;max-width:440px;text-align:center;box-shadow:0 10px 30px rgba(15,23,42,0.06);">
    <div style="width:12px;height:12px;border-radius:999px;background:{accent};margin:0 auto 16px;"></div>
    <h1 style="margin:0 0 12px;font-size:20px;color:#0f172a;">{heading}</h1>
    {paragraphs}
  </div>
</body>
</html>"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_callback_query_params() {
        let parsed = parse_request_line("GET /auth/callback?code=c123&state=s456 HTTP/1.1")
            .expect("should parse valid GET line");
        assert_eq!(parsed.path, "/auth/callback");
        assert_eq!(parsed.query.get("code").map(String::as_str), Some("c123"));
        assert_eq!(parsed.query.get("state").map(String::as_str), Some("s456"));
    }

    #[test]
    fn binds_ephemeral_loopback_port() {
        let listener = LoopbackListener::bind(None, true).expect("should bind ephemeral port");
        assert!(listener.port > 0);
    }
}

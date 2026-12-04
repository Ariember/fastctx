//! Serve the FastCtx file tools over MCP on stdin and stdout.

use fastctx::server::FastCtxServer;
use rmcp::{ServiceExt, service::QuitReason, transport::stdio};
use std::error::Error;

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn Error>> {
    let service = FastCtxServer::new().serve(stdio()).await?;
    if let QuitReason::JoinError(error) = service.waiting().await? {
        return Err(error.into());
    }
    Ok(())
}

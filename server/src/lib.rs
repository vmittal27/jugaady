//! The Cloudflare Worker. Static files are served without running any of this;
//! `/ws` goes to the one Durable Object that holds the game.

mod room;
mod test_players;

use worker::{Context, Env, Request, Response, Result, event};

#[event(fetch)]
async fn fetch(req: Request, env: Env, _ctx: Context) -> Result<Response> {
    if req.path() != "/ws" {
        return Response::error("Not found", 404);
    }
    if req.headers().get("Upgrade")?.as_deref() != Some("websocket") {
        return Response::error("Expected a WebSocket", 426);
    }
    env.durable_object("ROOM")?
        .get_by_name("juggardy")?
        .fetch_with_request(req)
        .await
}

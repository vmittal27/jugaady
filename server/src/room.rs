use std::cell::RefCell;
use std::collections::BTreeMap;

use jugaady_game::protocol::{Hello, HostCommand, PlayerCommand, ServerMessage, TvCommand};
use jugaady_game::{Board, Game};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use worker::wasm_bindgen::{JsCast, JsValue};
use worker::worker_sys::DurableObjectState;
use worker::{
    DurableObject, Env, Request, Response, ResponseBuilder, Result, State, WebSocket,
    WebSocketIncomingMessage, WebSocketPair, WebSocketRequestResponsePair, console_error,
    console_warn, durable_object, wasm_bindgen,
};

use crate::test_players;

/// A TV that has been silent this long is gone, even if its connection never
/// closed. It pings every 5 seconds, or every minute if its window is hidden.
const TV_SILENCE_MS: i64 = 75_000;

/// Once nobody has been connected for this long, the game is over and everything is
/// deleted.
const IDLE_MS: i64 = 2 * 60 * 60 * 1000;

/// Holds the game and every connection to it.
///
/// Cloudflare drops this from memory when nothing is happening but keeps the
/// connections open, so anything that must last is in `Saved` or a socket's `Role`.
#[durable_object]
pub struct Room {
    state: State,
    /// The same thing as `state`, for the one call that `worker` does not offer.
    raw_state: JsValue,
    env: Env,
    saved: RefCell<Saved>,
}

#[derive(Serialize, Deserialize)]
struct Saved {
    game: Game,
    /// Each phone's secret token, and the player it belongs to.
    tokens: BTreeMap<String, u32>,
    /// When someone last connected, did something or left. Pings since then are not
    /// in here: see `last_seen`. Missing from games saved before this was added.
    #[serde(default = "now")]
    last_active: i64,
}

impl Saved {
    fn new() -> Self {
        Saved {
            game: Game::new(Board::sample()),
            tokens: BTreeMap::new(),
            last_active: now(),
        }
    }
}

/// Who is at the other end of a socket. It has none until its `Hello`.
#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
enum Role {
    Host,
    Tv {
        since: i64,
    },
    /// The player is None until this phone joins.
    Player(Option<u32>),
    Left,
}

#[derive(Deserialize)]
struct Row {
    json: String,
}

fn now() -> i64 {
    js_sys::Date::now() as i64
}

fn role(socket: &WebSocket) -> Option<Role> {
    socket.deserialize_attachment().ok().flatten()
}

fn send(socket: &WebSocket, message: &ServerMessage) {
    match serde_json::to_string(message) {
        // This fails if the socket is closing, and then nobody is there to miss it.
        Ok(json) => drop(socket.send_with_str(json)),
        Err(error) => console_error!("Could not write a message: {error}"),
    }
}

fn parse<T: DeserializeOwned>(json: &str) -> Option<T> {
    // The message itself may hold the passcode or a token, so it is not logged.
    serde_json::from_str(json)
        .inspect_err(|error| console_warn!("Ignored a message: {error}"))
        .ok()
}

impl DurableObject for Room {
    fn new(state: State, env: Env) -> Self {
        let raw_state = JsValue::from(state._inner());
        let state = State::from(raw_state.clone().unchecked_into::<DurableObjectState>());
        // The runtime answers these by itself, without waking the game up.
        if let Ok(pair) = WebSocketRequestResponsePair::new("ping", "pong") {
            state.set_websocket_auto_response(&pair);
        }
        let saved = load(&state).unwrap_or_else(|error| {
            console_error!("Could not load the saved game, so starting a new one: {error}");
            None
        });
        let mut saved = saved.unwrap_or_else(Saved::new);
        saved.game.sync_teams();
        Self {
            state,
            raw_state,
            env,
            saved: RefCell::new(saved),
        }
    }

    async fn fetch(&self, _req: Request) -> Result<Response> {
        let pair = WebSocketPair::new()?;
        self.state.accept_web_socket(&pair.server);
        Ok(ResponseBuilder::new()
            .with_status(101)
            .with_websocket(pair.client)
            .empty())
    }

    async fn websocket_message(
        &self,
        socket: WebSocket,
        message: WebSocketIncomingMessage,
    ) -> Result<()> {
        let WebSocketIncomingMessage::String(json) = message else {
            return Ok(());
        };
        // Each role can only send its own commands: nothing a phone sends is ever
        // read as a host command.
        let changed = match role(&socket) {
            None => return self.hello(&socket, &json).await,
            Some(Role::Host) => parse(&json).is_some_and(|command| self.host(command)),
            Some(Role::Tv { .. }) => parse(&json).is_some_and(|command| self.tv(command)),
            Some(Role::Player(id)) => match parse(&json) {
                Some(command) => self.player(&socket, id, command)?,
                None => false,
            },
            Some(Role::Left) => false,
        };
        if changed {
            self.saved.borrow_mut().last_active = now();
            self.publish().await
        } else {
            Ok(())
        }
    }

    async fn websocket_close(
        &self,
        socket: WebSocket,
        _code: usize,
        _reason: String,
        _was_clean: bool,
    ) -> Result<()> {
        // Without this reply the other end waits 10 seconds before giving up. It
        // fails if the connection is already gone, which is fine.
        drop(socket.close(Some(1000), Some("")));
        self.left(&socket).await
    }

    async fn websocket_error(&self, socket: WebSocket, _error: worker::Error) -> Result<()> {
        self.left(&socket).await
    }

    /// Runs when a timer is due, or when everyone may have been gone for too long.
    async fn alarm(&self) -> Result<Response> {
        let last_seen = self.last_seen();
        self.saved.borrow_mut().last_active = last_seen;
        if now() >= last_seen + IDLE_MS {
            self.clear()?;
            return Response::empty();
        }
        let ticked = self.saved.borrow_mut().game.tick(now());
        if ticked {
            self.publish().await?;
        } else {
            self.save()?;
            self.set_alarm().await?;
        }
        Response::empty()
    }
}

fn load(state: &State) -> Result<Option<Saved>> {
    let sql = state.storage().sql();
    sql.exec(
        "CREATE TABLE IF NOT EXISTS saved (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL)",
        None,
    )?;
    let rows: Vec<Row> = sql.exec("SELECT json FROM saved", None)?.to_array()?;
    Ok(rows
        .first()
        .map(|row| serde_json::from_str(&row.json))
        .transpose()?)
}

impl Room {
    async fn hello(&self, socket: &WebSocket, json: &str) -> Result<()> {
        let Some(hello) = parse(json) else {
            return Ok(());
        };
        match hello {
            Hello::Host { secret } => {
                // Reads as a plain variable in development and a secret once deployed.
                let expected = self.env.secret("HOST_SECRET").map(|s| s.to_string());
                if let Err(error) = &expected {
                    console_error!("HOST_SECRET is not set, so no host can sign in: {error}");
                }
                if expected
                    .ok()
                    .is_none_or(|expected| expected.is_empty() || expected != secret)
                {
                    send(socket, &ServerMessage::Denied);
                    return Ok(());
                }
                socket.serialize_attachment(Role::Host)?;
                self.send_state(socket);
            }
            Hello::Tv => {
                socket.serialize_attachment(Role::Tv { since: now() })?;
                self.send_state(socket);
                self.send_to_hosts();
            }
            Hello::Player { token } => {
                let id = token.and_then(|t| self.saved.borrow().tokens.get(&t).copied());
                socket.serialize_attachment(Role::Player(id))?;
                self.send_state(socket);
            }
        }
        self.saved.borrow_mut().last_active = now();
        self.save()?;
        self.set_alarm().await
    }

    /// These three return true if everyone needs to hear about a change.
    fn host(&self, command: HostCommand) -> bool {
        let Saved { game, tokens, .. } = &mut *self.saved.borrow_mut();
        game.tick(now());
        if self.test_players_on() {
            test_players::handle(game, &command, |id| tokens.values().any(|&t| t == id));
        }
        game.handle_host(command, now(), js_sys::Math::random);
        tokens.retain(|_, &mut id| game.has_player(id));
        true
    }

    fn tv(&self, command: TvCommand) -> bool {
        let game = &mut self.saved.borrow_mut().game;
        game.tick(now());
        game.handle_tv(command);
        true
    }

    fn player(&self, socket: &WebSocket, id: Option<u32>, command: PlayerCommand) -> Result<bool> {
        let Saved { game, tokens, .. } = &mut *self.saved.borrow_mut();
        let ticked = game.tick(now());
        let id = id.filter(|&id| game.has_player(id));
        Ok(match (command, id) {
            // Losing buzzes change nothing, so nobody needs to hear about them.
            (PlayerCommand::Buzz { clue_id, attempt }, Some(id)) => {
                game.buzz(id, clue_id, attempt) || ticked
            }
            (PlayerCommand::Vote { poll_id, option }, Some(id)) => {
                game.vote(id, poll_id, option) || ticked
            }
            (PlayerCommand::Buzz { .. } | PlayerCommand::Vote { .. }, None) => ticked,
            (PlayerCommand::Join { name }, Some(id)) => {
                game.rename(id, &name);
                true
            }
            (PlayerCommand::Join { name }, None) => match game.join(&name) {
                Some(id) => {
                    let token = Uuid::new_v4().to_string();
                    tokens.insert(token.clone(), id);
                    socket.serialize_attachment(Role::Player(Some(id)))?;
                    send(socket, &ServerMessage::Joined { token });
                    true
                }
                None => ticked,
            },
        })
    }

    async fn left(&self, socket: &WebSocket) -> Result<()> {
        let was_tv = matches!(role(socket), Some(Role::Tv { .. }));
        // It can still be in the list of sockets for a moment.
        socket.serialize_attachment(Role::Left)?;
        if was_tv {
            self.send_to_hosts();
        }
        self.saved.borrow_mut().last_active = now();
        self.save()?;
        self.set_alarm().await
    }

    /// Saves the game, then sends everyone the new state. Cloudflare holds the
    /// messages back until the save is safe.
    async fn publish(&self) -> Result<()> {
        self.save()?;
        for socket in self.state.get_websockets() {
            self.send_state(&socket);
        }
        self.set_alarm().await
    }

    fn save(&self) -> Result<()> {
        let json = serde_json::to_string(&*self.saved.borrow())?;
        self.state.storage().sql().exec(
            "INSERT OR REPLACE INTO saved (id, json) VALUES (1, ?)",
            Some(vec![json.into()]),
        )?;
        Ok(())
    }

    /// There is only one alarm, so it is for whichever comes first. One left over
    /// from a timer that was stopped does no harm.
    async fn set_alarm(&self) -> Result<()> {
        let at = {
            let saved = self.saved.borrow();
            let expiry = saved.last_active + IDLE_MS;
            let deadline = saved.game.next_deadline();
            deadline.map_or(expiry, |at| at.min(expiry))
        };
        self.state.storage().set_alarm((at - now()).max(0)).await
    }

    /// Deletes everything and starts again with an empty lobby.
    fn clear(&self) -> Result<()> {
        self.state.storage().sql().exec("DELETE FROM saved", None)?;
        self.saved.replace(Saved::new());
        for socket in self.state.get_websockets() {
            // Player IDs start again from 1, so a phone that kept its old one would
            // become somebody else.
            if let Some(Role::Player(_)) = role(&socket) {
                socket.serialize_attachment(Role::Player(None))?;
            }
            self.send_state(&socket);
        }
        Ok(())
    }

    /// When anyone was last known to be here. A phone that is off or locked can look
    /// connected for hours, but it stops pinging.
    fn last_seen(&self) -> i64 {
        let sockets = self.state.get_websockets();
        let last_ping = sockets.iter().filter_map(|s| self.last_ping(s)).max();
        let last_active = self.saved.borrow().last_active;
        last_ping.map_or(last_active, |ping| ping.max(last_active))
    }

    fn is_live_tv(&self, socket: &WebSocket) -> bool {
        let Some(Role::Tv { since }) = role(socket) else {
            return false;
        };
        let last_heard = self.last_ping(socket).map_or(since, |ping| ping.max(since));
        now() - last_heard < TV_SILENCE_MS
    }

    fn last_ping(&self, socket: &WebSocket) -> Option<i64> {
        let name = JsValue::from("getWebSocketAutoResponseTimestamp");
        let method: js_sys::Function = js_sys::Reflect::get(&self.raw_state, &name)
            .ok()?
            .dyn_into()
            .ok()?;
        let date = method.call1(&self.raw_state, socket.as_ref()).ok()?;
        Some(date.dyn_ref::<js_sys::Date>()?.get_time() as i64)
    }

    fn send_to_hosts(&self) {
        for socket in self.state.get_websockets() {
            if role(&socket) == Some(Role::Host) {
                self.send_state(&socket);
            }
        }
    }

    fn send_state(&self, socket: &WebSocket) {
        let game = &self.saved.borrow().game;
        let message = match role(socket) {
            Some(Role::Host) => {
                let tv_connected = self
                    .state
                    .get_websockets()
                    .iter()
                    .any(|s| self.is_live_tv(s));
                let state = game.host_view(now(), tv_connected, self.test_players_on());
                ServerMessage::HostState { state }
            }
            Some(Role::Tv { .. }) => ServerMessage::TvState {
                state: game.tv_view(now()),
            },
            Some(Role::Player(id)) => ServerMessage::PlayerState {
                state: game.player_view(id),
            },
            Some(Role::Left) | None => return,
        };
        send(socket, &message);
    }

    fn test_players_on(&self) -> bool {
        self.env
            .var("TEST_PLAYERS")
            .is_ok_and(|v| v.to_string() == "true")
    }
}

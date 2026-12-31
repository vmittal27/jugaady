//! Every message between the clients and the server. `cargo test` writes the
//! TypeScript versions to client/src/lib/generated/protocol.ts.
//!
//! Use 32-bit integers: ts-rs turns 64-bit ones into `bigint`, which JSON.parse
//! never produces.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Longest player name, in characters.
pub const MAX_NAME_LENGTH: usize = 16;

macro_rules! message {
    ($(#[$meta:meta])* pub $($rest:tt)*) => {
        #[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
        #[serde(rename_all = "camelCase")]
        #[ts(export, export_to = "protocol.ts")]
        $(#[$meta])*
        pub $($rest)*
    };
}

message! {
    /// `src` is a file shipped with the app, such as "/media/tune-1.m4a".
    #[serde(deny_unknown_fields)]
    pub struct Media {
        pub kind: MediaKind,
        pub src: String,
    }
}

message! {
    pub enum MediaKind {
        Audio,
        Video,
    }
}

message! {
    /// `remainingMs` is measured when the message is sent, so clocks needn't agree.
    pub struct Timer {
        pub remaining_ms: u32,
        pub duration_ms: u32,
    }
}

message! {
    pub struct Playback {
        pub playing: bool,
        /// Goes up each time the host restarts the clip.
        pub restarts: u32,
        /// Set when the TV reports that it could not play the clip.
        pub error: Option<String>,
    }
}

message! {
    pub enum ClosedReason {
        Correct,
        TimeUp,
        AllMissed,
        Skipped,
    }
}

message! {
    #[serde(tag = "kind", rename_all_fields = "camelCase")]
    pub enum ClueStep {
        Live {
            attempt: u32,
            timer: Option<Timer>,
        },
        /// `timer` is null until the host starts it, and again once time is up.
        Answering {
            player_name: String,
            team_id: u32,
            timer: Option<Timer>,
            time_up: bool,
        },
        Closed {
            reason: ClosedReason,
            team_id: Option<u32>,
            revealed: bool,
        },
    }
}

message! {
    /// The clue's poll. It has nothing to do with the ruling or the scores.
    pub struct Poll {
        pub question: String,
        pub options: Vec<String>,
        pub step: PollStep,
    }
}

message! {
    #[serde(tag = "kind", rename_all_fields = "camelCase")]
    pub enum PollStep {
        /// Not opened yet. Only the host is told that there is one.
        Ready,
        /// Only the number of votes, so that the result stays a surprise.
        Open { votes: u32 },
        /// The votes for each option, in the same order.
        Closed { counts: Vec<u32> },
    }
}

message! {
    pub struct ActiveClue {
        pub clue_id: u32,
        pub category: String,
        pub value: i32,
        pub text: String,
        /// Always set for the host. Null for the TV until it is revealed.
        pub answer: Option<String>,
        /// The clip to play now: the answer's once it is revealed, if it has one.
        pub media: Option<Media>,
        pub answer_has_media: bool,
        pub playback: Playback,
        pub locked_out_team_ids: Vec<u32>,
        pub step: ClueStep,
        pub poll: Option<Poll>,
    }
}

message! {
    pub enum SlideKind {
        /// The first slide, with the name of the game.
        Title,
        Rule,
        /// Between the rules and the categories.
        Transition,
        Category,
    }
}

message! {
    /// One slide of the intro. `index` counts from 0.
    pub struct Slide {
        pub index: u32,
        pub count: u32,
        pub kind: SlideKind,
        pub title: String,
        /// Null for a category with no instructions in the clue file.
        pub text: Option<String>,
    }
}

message! {
    #[serde(tag = "kind", rename_all_fields = "camelCase")]
    #[allow(clippy::large_enum_variant)] // there is only ever one at a time
    pub enum Phase {
        Lobby,
        /// How to play and what the categories are, before the first clue.
        Intro {
            slide: Slide,
            music_playing: bool,
        },
        Board,
        Clue { clue: ActiveClue },
        GameOver { winner_team_ids: Vec<u32> },
    }
}

message! {
    pub struct Player {
        pub id: u32,
        pub name: String,
        pub team_id: Option<u32>,
    }
}

message! {
    pub struct Team {
        pub id: u32,
        pub name: String,
        pub color: String,
        pub score: i32,
    }
}

message! {
    pub struct Cell {
        pub clue_id: u32,
        pub value: i32,
        pub played: bool,
    }
}

message! {
    pub struct Category {
        pub title: String,
        pub cells: Vec<Cell>,
    }
}

message! {
    pub struct Settings {
        pub team_count: u32,
        pub buzz_seconds: u32,
        pub answer_seconds: u32,
        /// Whether the clue file's music plays under the intro.
        #[serde(default)]
        pub play_intro_music: bool,
    }
}

message! {
    pub struct GameView {
        pub categories: Vec<Category>,
        pub teams: Vec<Team>,
        pub players: Vec<Player>,
        /// The team that picks the next clue.
        pub control_team_id: Option<u32>,
        /// Sent from the lobby on, so the TV can load it before the intro.
        pub intro_music: Option<String>,
        /// Every clip and the intro music, for the TV to download ahead of time.
        pub media: Vec<String>,
        pub phase: Phase,
    }
}

message! {
    /// The clue file in use. `loadedAt` is milliseconds since 1970.
    pub struct BoardFile {
        pub name: String,
        pub loaded_at: f64,
    }
}

message! {
    pub struct HostView {
        #[serde(flatten)]
        pub game: GameView,
        pub settings: Settings,
        pub tv_connected: bool,
        pub can_undo: bool,
        /// Null until the host loads one.
        pub board_file: Option<BoardFile>,
        /// Why the last clue file was not loaded.
        pub board_error: Option<String>,
        /// True in development, where the host can add fake players.
        pub test_players: bool,
    }
}

message! {
    pub struct Me {
        pub name: String,
        pub team: Option<Team>,
        pub teammates: Vec<String>,
    }
}

message! {
    /// What one phone shows. It never includes the clue or its answer.
    pub struct PlayerView {
        /// Null until this phone has joined, or if the host removed the player.
        pub me: Option<Me>,
        pub phase: PlayerPhase,
        /// Set while a poll is open, when it takes the place of the buzzer.
        pub poll: Option<PlayerPoll>,
    }
}

message! {
    pub struct PlayerPoll {
        /// Goes up with every poll, so that late votes can be told apart.
        pub id: u32,
        pub question: String,
        pub options: Vec<String>,
        /// The position of the option this player picked.
        pub choice: Option<u32>,
    }
}

message! {
    /// Phones only show the buzzer: everything else is on the TV. `waiting` means
    /// there is nothing this player can buzz for right now.
    #[serde(tag = "kind", rename_all_fields = "camelCase")]
    pub enum PlayerPhase {
        Lobby,
        Waiting,
        Live { clue_id: u32, attempt: u32 },
        Answering { team: Team },
    }
}

message! {
    /// The phone keeps the `joined` token, so it can come back as the same player.
    #[serde(tag = "type", rename_all_fields = "camelCase")]
    pub enum ServerMessage {
        HostState { state: HostView },
        TvState { state: GameView },
        PlayerState { state: PlayerView },
        Joined { token: String },
        Denied,
    }
}

message! {
    /// The first message on every connection. It decides which of the commands
    /// below the server accepts from then on.
    #[serde(tag = "role", rename_all_fields = "camelCase")]
    pub enum Hello {
        Host { secret: String },
        Tv,
        Player { token: Option<String> },
    }
}

message! {
    pub enum MediaAction {
        Play,
        Pause,
        Restart,
    }
}

message! {
    #[serde(tag = "type", rename_all_fields = "camelCase")]
    pub enum HostCommand {
        /// `json` is the text of a clue file.
        LoadBoard { name: String, json: String },
        UpdateSettings { settings: Settings },
        /// Shuffles everyone into teams, whatever team they were on.
        AssignTeams,
        /// A null team takes the player off their team, which only works in the lobby.
        MovePlayer { player_id: u32, team_id: Option<u32> },
        RemovePlayer { player_id: u32 },
        RemoveAllPlayers,
        /// Begins with the intro.
        StartGame,
        /// Works whenever the board is up, so the intro can be shown again.
        ShowSlide { index: u32 },
        EndIntro,
        OpenClue { clue_id: u32 },
        /// Time to buzz in or time to answer, whichever is next.
        StartTimer,
        Judge { correct: bool },
        UndoRuling,
        SkipClue,
        PutBackClue,
        RevealAnswer,
        BackToBoard,
        /// Works once someone has got the clue right. Opening it again starts a new vote.
        OpenPoll,
        ClosePoll,
        MediaControl { action: MediaAction },
        SetScore { team_id: u32, score: i32 },
        EndGame,
        NewGame,
        /// Ignored unless `testPlayers` is on, like `testBuzz`.
        AddTestPlayers { count: u32 },
        TestBuzz { team_id: Option<u32> },
        TestVotes,
    }
}

message! {
    #[serde(tag = "type", rename_all_fields = "camelCase")]
    pub enum TvCommand {
        MediaEnded { clue_id: u32 },
        MediaError { clue_id: u32, message: String },
    }
}

message! {
    /// Joining again from the lobby changes the player's name.
    #[serde(tag = "type", rename_all_fields = "camelCase")]
    pub enum PlayerCommand {
        Join { name: String },
        Buzz { clue_id: u32, attempt: u32 },
        /// Voting again changes the vote.
        Vote { poll_id: u32, option: u32 },
    }
}

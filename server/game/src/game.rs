use std::collections::{BTreeMap, BTreeSet, HashSet};

use serde::{Deserialize, Serialize};

use crate::board::{Board, CLUE_COUNT, Clue, Found, VALUES};
use crate::intro;
use crate::protocol::*;

const TEAM_STYLES: [(&str, &str); 10] = [
    ("Red", "#e5383b"),
    ("Yellow", "#ffd23f"),
    ("Green", "#2fbf71"),
    ("Orange", "#ff8c2b"),
    ("Purple", "#a26bf0"),
    ("Pink", "#ff74b1"),
    ("Teal", "#25c9c9"),
    ("Silver", "#c3cad6"),
    ("Lime", "#b5e550"),
    ("Brown", "#b07a4b"),
];

/// The whole game. It is saved as JSON after every change.
///
/// Times are milliseconds since 1970, and `random` returns numbers in 0..1.
#[derive(Serialize, Deserialize)]
pub struct Game {
    board: Board,
    /// Missing from games saved before this was added.
    #[serde(default)]
    board_file: Option<BoardFile>,
    board_error: Option<String>,
    settings: Settings,
    players: Vec<Player>,
    teams: Vec<Team>,
    /// Whether the host had everyone shuffled into teams. If not, they are picking
    /// teams by hand, and new players wait to be picked.
    #[serde(default)]
    shuffled: bool,
    control_team_id: Option<u32>,
    stage: Stage,
    /// The slide on the TV while the intro is up.
    #[serde(default)]
    slide: Option<u32>,
    #[serde(default)]
    music_off: bool,
    clue: Option<OpenClue>,
    played: BTreeSet<u32>,
    undo: Option<Undo>,
    /// Apart from the clue, so that undoing a ruling leaves it alone.
    #[serde(default)]
    poll: Option<OpenPoll>,
    #[serde(default)]
    last_poll_id: u32,
    next_player_id: u32,
}

/// The latest poll, kept after it closes for its results.
#[derive(Serialize, Deserialize)]
struct OpenPoll {
    id: u32,
    clue_id: u32,
    open: bool,
    /// The option each player picked.
    votes: BTreeMap<u32, u32>,
}

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
enum Stage {
    Lobby,
    Playing,
    GameOver,
}

#[derive(Clone, Serialize, Deserialize)]
struct OpenClue {
    clue_id: u32,
    /// Goes up whenever the buzzers reopen, so that late buzzes can be told apart.
    attempt: u32,
    locked_out: Vec<u32>,
    playback: Playback,
    step: Step,
}

#[derive(Clone, Serialize, Deserialize)]
enum Step {
    Live {
        deadline: Option<Deadline>,
    },
    Answering {
        player_name: String,
        team_id: u32,
        deadline: Option<Deadline>,
        time_up: bool,
    },
    Closed {
        reason: ClosedReason,
        team_id: Option<u32>,
        revealed: bool,
    },
}

#[derive(Clone, Copy, Serialize, Deserialize)]
struct Deadline {
    at: i64,
    duration_ms: u32,
}

/// What a ruling changed, and the clue as it was before.
#[derive(Serialize, Deserialize)]
struct Undo {
    team_id: u32,
    delta: i32,
    control_team_id: Option<u32>,
    clue: OpenClue,
}

impl Deadline {
    fn after(seconds: u32, now: i64) -> Self {
        let duration_ms = seconds * 1000;
        Deadline {
            at: now + i64::from(duration_ms),
            duration_ms,
        }
    }

    fn view(self, now: i64) -> Timer {
        let remaining_ms = (self.at - now).clamp(0, self.duration_ms.into()) as u32;
        Timer {
            remaining_ms,
            duration_ms: self.duration_ms,
        }
    }
}

impl Playback {
    fn stopped() -> Self {
        Playback {
            playing: false,
            restarts: 0,
            error: None,
        }
    }
}

impl OpenClue {
    fn close(&mut self, reason: ClosedReason, team_id: Option<u32>) {
        self.step = Step::Closed {
            reason,
            team_id,
            revealed: false,
        };
        self.playback.playing = false;
    }

    /// `clue` is this clue's text, answer and clips.
    fn reveal(&mut self, clue: &Clue) {
        if let Step::Closed { revealed, .. } = &mut self.step
            && !*revealed
        {
            *revealed = true;
            // A different clip is coming on, and it waits for the host.
            if clue.answer_media.is_some() {
                self.playback = Playback::stopped();
            }
        }
    }

    fn is_revealed(&self) -> bool {
        matches!(self.step, Step::Closed { revealed: true, .. })
    }

    fn was_correct(&self) -> bool {
        matches!(
            self.step,
            Step::Closed {
                reason: ClosedReason::Correct,
                ..
            }
        )
    }

    /// The clip that is on the TV now.
    fn clip<'a>(&self, clue: &'a Clue) -> Option<&'a Media> {
        let answer = clue.answer_media.as_ref().filter(|_| self.is_revealed());
        answer.or(clue.media.as_ref())
    }
}

fn pick(count: usize, random: fn() -> f64) -> usize {
    ((random() * count as f64) as usize).min(count.saturating_sub(1))
}

impl Game {
    pub fn new(board: Board) -> Self {
        let mut game = Game {
            board,
            board_file: None,
            board_error: None,
            settings: Settings {
                team_count: 4,
                buzz_seconds: 10,
                answer_seconds: 10,
            },
            players: vec![],
            teams: vec![],
            shuffled: false,
            control_team_id: None,
            stage: Stage::Lobby,
            slide: None,
            music_off: false,
            clue: None,
            played: BTreeSet::new(),
            undo: None,
            poll: None,
            last_poll_id: 0,
            next_player_id: 1,
        };
        game.sync_teams();
        game
    }

    /// In the lobby, makes the teams match the settings. Games saved by older versions
    /// need this too, as they had no teams until the first shuffle.
    pub fn sync_teams(&mut self) {
        if self.stage != Stage::Lobby {
            return;
        }
        let count = self.settings.team_count as usize;
        self.teams.truncate(count);
        for (id, (name, color)) in (1..).zip(&TEAM_STYLES[..count]).skip(self.teams.len()) {
            self.teams.push(Team {
                id,
                name: name.to_string(),
                color: color.to_string(),
                score: 0,
            });
        }
        for player in &mut self.players {
            player
                .team_id
                .take_if(|id| self.teams.iter().all(|t| t.id != *id));
        }
    }

    fn smallest_team(&self) -> Option<u32> {
        let ids = self.teams.iter().map(|t| t.id);
        ids.min_by_key(|&id| self.team_size(id))
    }

    /// Any team that has players.
    fn random_team(&self, random: fn() -> f64) -> Option<u32> {
        let ids = self.teams.iter().map(|t| t.id);
        let ids: Vec<u32> = ids.filter(|&id| self.team_size(id) > 0).collect();
        ids.get(pick(ids.len(), random)).copied()
    }

    pub fn players(&self) -> &[Player] {
        &self.players
    }

    pub fn has_player(&self, id: u32) -> bool {
        self.player(id).is_some()
    }

    fn player(&self, id: u32) -> Option<&Player> {
        self.players.iter().find(|p| p.id == id)
    }

    fn team(&self, id: u32) -> Option<&Team> {
        self.teams.iter().find(|t| t.id == id)
    }

    fn team_mut(&mut self, id: u32) -> Option<&mut Team> {
        self.teams.iter_mut().find(|t| t.id == id)
    }

    fn team_size(&self, id: u32) -> usize {
        self.players
            .iter()
            .filter(|p| p.team_id == Some(id))
            .count()
    }

    /// Returns the new player's ID, or None if the name is blank.
    pub fn join(&mut self, name: &str) -> Option<u32> {
        let name = self.free_name(name, None)?;
        let id = self.next_player_id;
        self.next_player_id += 1;
        let picking = self.stage == Stage::Lobby && !self.shuffled;
        let team_id = self.smallest_team().filter(|_| !picking);
        self.players.push(Player { id, name, team_id });
        Some(id)
    }

    /// Names are fixed once the game starts, so the host and TV stay in step.
    pub fn rename(&mut self, player_id: u32, name: &str) {
        if self.stage != Stage::Lobby {
            return;
        }
        let Some(name) = self.free_name(name, Some(player_id)) else {
            return;
        };
        if let Some(player) = self.players.iter_mut().find(|p| p.id == player_id) {
            player.name = name;
        }
    }

    /// Two people called Sam become "Sam" and "Sam 2".
    fn free_name(&self, wanted: &str, except_id: Option<u32>) -> Option<String> {
        let shorten = |s: &str, max| {
            s.chars()
                .take(max)
                .collect::<String>()
                .trim_end()
                .to_owned()
        };
        let tidy = wanted.split_whitespace().collect::<Vec<_>>().join(" ");
        let base = shorten(&tidy, MAX_NAME_LENGTH);
        if base.is_empty() {
            return None;
        }
        let taken: HashSet<String> = self
            .players
            .iter()
            .filter(|p| Some(p.id) != except_id)
            .map(|p| p.name.to_lowercase())
            .collect();
        let mut name = base.clone();
        let mut n = 2;
        while taken.contains(&name.to_lowercase()) {
            let suffix = format!(" {n}");
            name = shorten(&base, MAX_NAME_LENGTH - suffix.len()) + &suffix;
            n += 1;
        }
        Some(name)
    }

    /// Returns true if this buzz won. The first valid one always does. Call `tick`
    /// first, so that a buzz after the deadline is too late.
    pub fn buzz(&mut self, player_id: u32, clue_id: u32, attempt: u32) -> bool {
        let Some(player) = self.players.iter().find(|p| p.id == player_id) else {
            return false;
        };
        let (Some(team_id), Some(clue)) = (player.team_id, &mut self.clue) else {
            return false;
        };
        if !matches!(clue.step, Step::Live { .. })
            || (clue.clue_id, clue.attempt) != (clue_id, attempt)
            || clue.locked_out.contains(&team_id)
            || self.poll.as_ref().is_some_and(|p| p.open)
        {
            return false;
        }
        self.poll = None; // it was about the answer before this one
        clue.step = Step::Answering {
            player_name: player.name.clone(),
            team_id,
            deadline: None, // the host starts it
            time_up: false,
        };
        clue.playback.playing = false; // so the room can hear the answer
        true
    }

    /// When `tick` next has something to do.
    pub fn next_deadline(&self) -> Option<i64> {
        match &self.clue.as_ref()?.step {
            Step::Live { deadline } | Step::Answering { deadline, .. } => deadline.map(|d| d.at),
            Step::Closed { .. } => None,
        }
    }

    /// Applies a timer that has run out. Returns true if one had.
    pub fn tick(&mut self, now: i64) -> bool {
        if self.next_deadline().is_none_or(|at| now < at) {
            return false;
        }
        let Some(clue) = &mut self.clue else {
            return false;
        };
        match &mut clue.step {
            Step::Live { .. } => clue.close(ClosedReason::TimeUp, None),
            // The host still rules, so an answer in progress can be accepted.
            Step::Answering {
                deadline, time_up, ..
            } => {
                *deadline = None;
                *time_up = true;
            }
            Step::Closed { .. } => {}
        }
        true
    }

    /// Returns true if this changed the player's vote.
    pub fn vote(&mut self, player_id: u32, poll_id: u32, option: u32) -> bool {
        if !self.has_player(player_id) {
            return false;
        }
        let Some(poll) = self.poll.as_mut().filter(|p| p.open && p.id == poll_id) else {
            return false;
        };
        let found = self.board.find(poll.clue_id);
        let options = found.and_then(|f| f.clue.poll.as_ref().map(|p| p.options.len()));
        options.is_some_and(|count| (option as usize) < count)
            && poll.votes.insert(player_id, option) != Some(option)
    }

    fn open_poll(&mut self) {
        let Some(clue) = &self.clue else { return };
        let has_poll = |f: Found| f.clue.poll.is_some();
        if !self.board.find(clue.clue_id).is_some_and(has_poll)
            || self.poll.as_ref().is_some_and(|p| p.open)
        {
            return;
        }
        if !clue.was_correct() {
            return;
        }
        self.last_poll_id += 1;
        self.poll = Some(OpenPoll {
            id: self.last_poll_id,
            clue_id: clue.clue_id,
            open: true,
            votes: BTreeMap::new(),
        });
    }

    fn close_poll(&mut self) {
        if let Some(poll) = &mut self.poll {
            poll.open = false;
        }
    }

    pub fn handle_tv(&mut self, command: TvCommand) {
        let (clue_id, error) = match command {
            TvCommand::MediaEnded { clue_id } => (clue_id, None),
            TvCommand::MediaError { clue_id, message } => (clue_id, Some(message)),
        };
        if let Some(clue) = self.clue.as_mut().filter(|c| c.clue_id == clue_id) {
            clue.playback.error = error;
            clue.playback.playing = false;
        }
    }

    /// Commands that make no sense right now are ignored. Call `tick` first.
    pub fn handle_host(&mut self, command: HostCommand, now: i64, random: fn() -> f64) {
        match command {
            HostCommand::LoadBoard { name, json } => {
                if self.stage == Stage::Lobby {
                    self.board_error = match Board::parse(&json) {
                        Ok(board) => {
                            self.board = board;
                            self.board_file = Some(BoardFile {
                                name,
                                loaded_at: now as f64,
                            });
                            None
                        }
                        Err(error) => Some(error),
                    };
                }
            }

            HostCommand::UpdateSettings { settings } => {
                self.settings = Settings {
                    team_count: settings.team_count.clamp(2, TEAM_STYLES.len() as u32),
                    buzz_seconds: settings.buzz_seconds.clamp(1, 10),
                    answer_seconds: settings.answer_seconds.clamp(1, 10),
                };
                self.sync_teams();
            }

            HostCommand::AssignTeams => self.assign_teams(random),

            HostCommand::MovePlayer { player_id, team_id } => {
                let allowed = match team_id {
                    Some(id) => self.team(id).is_some(),
                    None => self.stage == Stage::Lobby,
                };
                if allowed && let Some(player) = self.players.iter_mut().find(|p| p.id == player_id)
                {
                    player.team_id = team_id;
                }
            }

            HostCommand::RemovePlayer { player_id } => {
                self.players.retain(|p| p.id != player_id);
                if let Some(poll) = &mut self.poll {
                    poll.votes.remove(&player_id);
                }
            }

            HostCommand::RemoveAllPlayers => {
                if self.stage == Stage::Lobby {
                    self.players.clear();
                    self.shuffled = false;
                }
            }

            HostCommand::StartGame => self.start(random),

            HostCommand::ShowSlide { index } => {
                let count = intro::slides(&self.board, &self.settings).len();
                if self.stage == Stage::Playing && self.clue.is_none() && (index as usize) < count {
                    self.slide = Some(index);
                }
            }
            HostCommand::EndIntro => self.slide = None,
            HostCommand::SetIntroMusic { playing } => self.music_off = !playing,

            HostCommand::OpenClue { clue_id } => {
                if self.stage == Stage::Playing
                    && self.slide.is_none()
                    && self.clue.is_none()
                    && self.board.find(clue_id).is_some()
                    && !self.played.contains(&clue_id)
                {
                    self.undo = None;
                    self.poll = None;
                    self.clue = Some(OpenClue {
                        clue_id,
                        attempt: 1,
                        locked_out: vec![],
                        playback: Playback::stopped(),
                        step: Step::Live { deadline: None },
                    });
                }
            }

            HostCommand::StartTimer => match self.clue.as_mut().map(|c| &mut c.step) {
                Some(Step::Live {
                    deadline: deadline @ None,
                }) if self.poll.as_ref().is_none_or(|p| !p.open) => {
                    *deadline = Some(Deadline::after(self.settings.buzz_seconds, now));
                }
                Some(Step::Answering {
                    deadline: deadline @ None,
                    time_up,
                    ..
                }) => {
                    *deadline = Some(Deadline::after(self.settings.answer_seconds, now));
                    *time_up = false;
                }
                _ => {}
            },

            HostCommand::Judge { correct } => self.judge(correct),
            HostCommand::UndoRuling => self.undo_ruling(),

            HostCommand::SkipClue => {
                if let Some(clue) = &mut self.clue
                    && matches!(clue.step, Step::Live { .. })
                {
                    clue.close(ClosedReason::Skipped, None);
                }
            }

            HostCommand::PutBackClue => {
                self.clue
                    .take_if(|c| matches!(c.step, Step::Live { .. }) && c.locked_out.is_empty());
            }

            HostCommand::RevealAnswer => {
                if let Some(open) = &mut self.clue
                    && let Some(found) = self.board.find(open.clue_id)
                {
                    open.reveal(found.clue);
                }
            }

            HostCommand::BackToBoard => {
                if let Some(clue) = self.clue.take_if(|c| matches!(c.step, Step::Closed { .. })) {
                    self.played.insert(clue.clue_id);
                    if !clue.was_correct() {
                        self.control_team_id = self.random_team(random);
                    }
                    self.close_poll();
                    if self.played.len() == CLUE_COUNT {
                        self.stage = Stage::GameOver;
                    }
                }
            }

            HostCommand::OpenPoll => self.open_poll(),
            HostCommand::ClosePoll => self.close_poll(),

            HostCommand::MediaControl { action } => {
                if let Some(clue) = &mut self.clue
                    && self
                        .board
                        .find(clue.clue_id)
                        .is_some_and(|f| clue.clip(f.clue).is_some())
                {
                    clue.playback.error = None;
                    clue.playback.playing = action != MediaAction::Pause;
                    if action == MediaAction::Restart {
                        clue.playback.restarts += 1;
                    }
                }
            }

            HostCommand::SetScore { team_id, score } => {
                if let Some(team) = self.team_mut(team_id) {
                    team.score = score;
                }
            }

            HostCommand::EndGame => {
                if self.stage == Stage::Playing {
                    self.slide = None;
                    self.clue = None;
                    self.undo = None;
                    self.poll = None;
                    self.stage = Stage::GameOver;
                }
            }

            HostCommand::NewGame => {
                self.stage = Stage::Lobby;
                self.slide = None;
                self.clue = None;
                self.undo = None;
                self.poll = None;
                self.control_team_id = None;
                self.teams.clear();
                self.shuffled = false;
                self.played.clear();
                for player in &mut self.players {
                    player.team_id = None;
                }
                self.sync_teams();
            }

            // Fake players belong to the server, not the rules.
            HostCommand::AddTestPlayers { .. }
            | HostCommand::TestBuzz { .. }
            | HostCommand::TestVotes => {}
        }
    }

    fn assign_teams(&mut self, random: fn() -> f64) {
        let count = self.settings.team_count as usize;
        if self.stage != Stage::Lobby || self.players.len() < count {
            return;
        }
        self.shuffled = true;
        let mut order: Vec<usize> = (0..self.players.len()).collect();
        for i in (1..order.len()).rev() {
            order.swap(i, pick(i + 1, random));
        }
        for (i, player) in order.into_iter().enumerate() {
            self.players[player].team_id = Some(self.teams[i % count].id);
        }
    }

    /// Anyone without a team goes to the smallest. Every team needs a player.
    fn start(&mut self, random: fn() -> f64) {
        let empty = self.teams.iter().filter(|t| self.team_size(t.id) == 0);
        let waiting = self.players.iter().filter(|p| p.team_id.is_none());
        if self.stage != Stage::Lobby || empty.count() > waiting.count() {
            return;
        }
        for i in 0..self.players.len() {
            if self.players[i].team_id.is_none() {
                self.players[i].team_id = self.smallest_team();
            }
        }
        self.stage = Stage::Playing;
        self.slide = Some(0);
        self.music_off = false;
        self.control_team_id = self.random_team(random);
    }

    fn judge(&mut self, correct: bool) {
        let Some(clue) = &mut self.clue else { return };
        let Step::Answering { team_id, .. } = clue.step else {
            return;
        };
        let Some(found) = self.board.find(clue.clue_id) else {
            return;
        };
        let Some(team) = self.teams.iter_mut().find(|t| t.id == team_id) else {
            return;
        };
        let delta = if correct { found.value } else { -found.value };
        self.undo = Some(Undo {
            team_id,
            delta,
            control_team_id: self.control_team_id,
            clue: clue.clone(),
        });
        team.score += delta;
        if correct {
            self.control_team_id = Some(team_id);
            clue.close(ClosedReason::Correct, Some(team_id));
            // It has just been said out loud, so show it straight away.
            clue.reveal(found.clue);
            return;
        }
        clue.locked_out.push(team_id);
        let anyone_left = self
            .players
            .iter()
            .filter_map(|p| p.team_id)
            .any(|team_id| !clue.locked_out.contains(&team_id));
        if anyone_left {
            clue.attempt += 1;
            clue.step = Step::Live { deadline: None };
        } else {
            clue.close(ClosedReason::AllMissed, None);
        }
    }

    fn undo_ruling(&mut self) {
        let Some(Undo {
            team_id,
            delta,
            control_team_id,
            mut clue,
        }) = self.undo.take()
        else {
            return;
        };
        if let Some(team) = self.team_mut(team_id) {
            team.score -= delta;
        }
        self.control_team_id = control_team_id;
        // Attempts only go up, so buzzes sent before the undo stay stale.
        let current = self.clue.as_ref().map_or(0, |c| c.attempt);
        clue.attempt = clue.attempt.max(current) + 1;
        if let Step::Answering { deadline, .. } = &mut clue.step {
            *deadline = None;
        }
        self.played.remove(&clue.clue_id);
        self.slide = None;
        self.clue = Some(clue);
        self.stage = Stage::Playing;
    }

    fn phase_view(&self, for_host: bool, now: i64) -> Phase {
        match self.stage {
            Stage::Lobby => return Phase::Lobby,
            Stage::GameOver => {
                let best = self.teams.iter().map(|t| t.score).max();
                let winners = self.teams.iter().filter(|t| Some(t.score) == best);
                return Phase::GameOver {
                    winner_team_ids: winners.map(|t| t.id).collect(),
                };
            }
            Stage::Playing => {}
        }
        if let Some(index) = self.slide {
            let mut slides = intro::slides(&self.board, &self.settings).into_iter();
            if let Some(slide) = slides.nth(index as usize) {
                return Phase::Intro {
                    slide,
                    music_playing: !self.music_off,
                };
            }
        }
        let Some(open) = &self.clue else {
            return Phase::Board;
        };
        let Some(found) = self.board.find(open.clue_id) else {
            return Phase::Board;
        };
        let show_answer = for_host || open.is_revealed();
        let timer = |deadline: &Option<Deadline>| deadline.map(|d| d.view(now));
        Phase::Clue {
            clue: ActiveClue {
                clue_id: open.clue_id,
                category: found.category.title.clone(),
                value: found.value,
                text: found.clue.text.clone(),
                answer: show_answer.then(|| found.clue.answer.clone()),
                media: open.clip(found.clue).cloned(),
                answer_has_media: found.clue.answer_media.is_some(),
                playback: open.playback.clone(),
                locked_out_team_ids: open.locked_out.clone(),
                poll: self.poll_view(open.clue_id, found.clue, for_host),
                step: match &open.step {
                    Step::Live { deadline } => ClueStep::Live {
                        attempt: open.attempt,
                        timer: timer(deadline),
                    },
                    Step::Answering {
                        player_name,
                        team_id,
                        deadline,
                        time_up,
                    } => ClueStep::Answering {
                        player_name: player_name.clone(),
                        team_id: *team_id,
                        timer: timer(deadline),
                        time_up: *time_up,
                    },
                    Step::Closed {
                        reason,
                        team_id,
                        revealed,
                    } => ClueStep::Closed {
                        reason: reason.clone(),
                        team_id: *team_id,
                        revealed: *revealed,
                    },
                },
            },
        }
    }

    fn poll_view(&self, clue_id: u32, clue: &Clue, for_host: bool) -> Option<Poll> {
        let question = clue.poll.as_ref()?;
        let step = match self.poll.as_ref().filter(|p| p.clue_id == clue_id) {
            None if for_host => PollStep::Ready,
            None => return None,
            Some(poll) if poll.open => PollStep::Open {
                votes: poll.votes.len() as u32,
            },
            Some(poll) => {
                let votes = |i| poll.votes.values().filter(|&&v| v == i).count() as u32;
                PollStep::Closed {
                    counts: (0..question.options.len() as u32).map(votes).collect(),
                }
            }
        };
        Some(Poll {
            question: question.question.clone(),
            options: question.options.clone(),
            step,
        })
    }

    fn player_poll(&self, player_id: u32) -> Option<PlayerPoll> {
        let poll = self.poll.as_ref().filter(|p| p.open)?;
        let question = self.board.find(poll.clue_id)?.clue.poll.as_ref()?;
        Some(PlayerPoll {
            id: poll.id,
            question: question.question.clone(),
            options: question.options.clone(),
            choice: poll.votes.get(&player_id).copied(),
        })
    }

    fn view(&self, for_host: bool, now: i64) -> GameView {
        let rows = VALUES.len() as u32;
        GameView {
            categories: (0..)
                .zip(&self.board.categories)
                .map(|(column, category)| Category {
                    title: category.title.clone(),
                    cells: (column * rows..)
                        .zip(VALUES)
                        .map(|(clue_id, value)| Cell {
                            clue_id,
                            value,
                            played: self.played.contains(&clue_id),
                        })
                        .collect(),
                })
                .collect(),
            teams: self.teams.clone(),
            players: self.players.clone(),
            control_team_id: self.control_team_id,
            intro_music: self.board.intro_music.clone(),
            phase: self.phase_view(for_host, now),
        }
    }

    pub fn tv_view(&self, now: i64) -> GameView {
        self.view(false, now)
    }

    pub fn host_view(&self, now: i64, tv_connected: bool, test_players: bool) -> HostView {
        HostView {
            game: self.view(true, now),
            settings: self.settings.clone(),
            tv_connected,
            can_undo: self.undo.is_some(),
            board_file: self.board_file.clone(),
            board_error: self.board_error.clone(),
            test_players,
        }
    }

    pub fn player_view(&self, player_id: Option<u32>) -> PlayerView {
        let me = player_id.and_then(|id| self.player(id));
        PlayerView {
            me: me.map(|me| Me {
                name: me.name.clone(),
                team: me.team_id.and_then(|id| self.team(id)).cloned(),
                teammates: self
                    .players
                    .iter()
                    .filter(|p| p.team_id.is_some() && p.team_id == me.team_id && p.id != me.id)
                    .map(|p| p.name.clone())
                    .collect(),
            }),
            phase: self.player_phase(me.and_then(|me| me.team_id)),
            poll: me.and_then(|me| self.player_poll(me.id)),
        }
    }

    fn player_phase(&self, my_team_id: Option<u32>) -> PlayerPhase {
        if self.stage == Stage::Lobby {
            return PlayerPhase::Lobby;
        }
        let Some(clue) = &self.clue else {
            return PlayerPhase::Waiting;
        };
        match &clue.step {
            Step::Answering { team_id, .. } => match self.team(*team_id) {
                Some(team) => PlayerPhase::Answering { team: team.clone() },
                None => PlayerPhase::Waiting,
            },
            Step::Live { .. } if my_team_id.is_some_and(|id| !clue.locked_out.contains(&id)) => {
                PlayerPhase::Live {
                    clue_id: clue.clue_id,
                    attempt: clue.attempt,
                }
            }
            _ => PlayerPhase::Waiting,
        }
    }
}

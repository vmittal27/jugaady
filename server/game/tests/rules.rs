use jugaady_game::protocol::*;
use jugaady_game::{Board, Game};

/// A game with a clock that only moves when told to.
struct Table {
    game: Game,
    now: i64,
}

fn random() -> f64 {
    0.6
}

/// The lobby before the host has shuffled or picked anyone.
fn waiting(teams: u32, players: usize) -> Table {
    let mut table = Table {
        game: Game::new(Board::sample()),
        now: 1000,
    };
    for i in 0..players {
        table.game.join(&format!("P{i}"));
    }
    table.teams(teams);
    table
}

fn lobby(teams: u32, players: usize) -> Table {
    let mut table = waiting(teams, players);
    table.run(HostCommand::AssignTeams);
    table
}

fn playing(teams: u32, players: usize) -> Table {
    let mut table = lobby(teams, players);
    table.start();
    table
}

impl Table {
    fn run(&mut self, command: HostCommand) {
        self.game.tick(self.now);
        self.game.handle_host(command, self.now, random);
    }

    /// Starts the game and skips the intro.
    fn start(&mut self) {
        self.run(HostCommand::StartGame);
        self.run(HostCommand::EndIntro);
    }

    fn slide(&self) -> Option<Slide> {
        match self.tv().phase {
            Phase::Intro { slide, .. } => Some(slide),
            _ => None,
        }
    }

    fn teams(&mut self, team_count: u32) {
        self.run(HostCommand::UpdateSettings {
            settings: Settings {
                team_count,
                buzz_seconds: 5,
                answer_seconds: 5,
                play_intro_music: false,
            },
        });
    }

    fn put(&mut self, player_id: u32, team_id: Option<u32>) {
        self.run(HostCommand::MovePlayer { player_id, team_id });
    }

    fn open(&mut self, clue_id: u32) {
        self.run(HostCommand::OpenClue { clue_id });
    }

    fn judge(&mut self, correct: bool) {
        self.run(HostCommand::Judge { correct });
    }

    fn wait(&mut self, ms: i64) {
        self.now += ms;
        self.game.tick(self.now);
    }

    fn member(&self, team_id: u32) -> u32 {
        self.game
            .players()
            .iter()
            .find(|p| p.team_id == Some(team_id))
            .unwrap()
            .id
    }

    fn phone(&self, player_id: u32) -> PlayerPhase {
        self.game.player_view(Some(player_id)).phase
    }

    /// Presses the buzzer with whatever clue and attempt the clue is really on.
    fn buzz(&mut self, team_id: u32) -> bool {
        self.game.tick(self.now);
        let attempt = match self.clue().step {
            ClueStep::Live { attempt, .. } => attempt,
            _ => 1,
        };
        let clue_id = self.clue().clue_id;
        self.game.buzz(self.member(team_id), clue_id, attempt)
    }

    fn host(&self) -> HostView {
        self.game.host_view(self.now, false, false)
    }

    fn tv(&self) -> GameView {
        self.game.tv_view(self.now)
    }

    fn clue(&self) -> ActiveClue {
        match self.tv().phase {
            Phase::Clue { clue } => clue,
            phase => panic!("expected a clue, not {phase:?}"),
        }
    }

    fn closed(&self) -> Option<ClosedReason> {
        match self.clue().step {
            ClueStep::Closed { reason, .. } => Some(reason),
            _ => None,
        }
    }

    fn score(&self, team_id: u32) -> i32 {
        self.tv()
            .teams
            .iter()
            .find(|t| t.id == team_id)
            .unwrap()
            .score
    }

    fn sizes(&self) -> Vec<usize> {
        let players = self.game.players();
        let size = |t: &Team| players.iter().filter(|p| p.team_id == Some(t.id)).count();
        self.tv().teams.iter().map(size).collect()
    }
}

fn answer(clue_id: u32) -> String {
    let mut table = playing(2, 2);
    table.open(clue_id);
    match table.host().game.phase {
        Phase::Clue { clue } => clue.answer.unwrap(),
        _ => unreachable!(),
    }
}

#[test]
fn the_board_is_5_categories_by_8_rows() {
    let categories = playing(2, 2).tv().categories;
    assert_eq!(categories.len(), 5);
    for category in categories {
        let values: Vec<i32> = category.cells.iter().map(|c| c.value).collect();
        assert_eq!(values, [100, 200, 300, 400, 500, 600, 700, 800]);
    }
}

#[test]
fn teams_are_even_and_late_joiners_go_to_the_smallest() {
    let mut table = playing(10, 47);
    let sizes = table.sizes();
    assert!(sizes.iter().max().unwrap() - sizes.iter().min().unwrap() <= 1);
    for _ in 0..3 {
        table.game.join("Late");
    }
    assert_eq!(table.sizes(), [5; 10]);
}

#[test]
fn teams_need_a_player_each() {
    let mut table = lobby(4, 3);
    assert_eq!(table.sizes(), [0; 4], "too few to shuffle");
    table.start();
    assert_eq!(table.tv().phase, Phase::Lobby, "too few to start");
    // Enough people, but all on one team.
    table.game.join("P3");
    for player_id in 1..=4 {
        table.put(player_id, Some(1));
    }
    table.start();
    assert_eq!(table.tv().phase, Phase::Lobby);
}

#[test]
fn the_host_can_pick_teams_without_shuffling_first() {
    let mut table = waiting(3, 6);
    assert_eq!(table.sizes(), [0; 3], "teams are there from the start");
    table.put(1, Some(3));
    table.put(2, Some(3));
    table.put(4, Some(1));
    table.put(4, None);
    table.put(5, Some(9)); // no such team
    table.game.join("Late");
    assert_eq!(table.sizes(), [0, 0, 2], "nobody else is placed");
    table.start();
    assert_eq!(table.tv().phase, Phase::Board);
    assert_eq!(table.sizes(), [3, 2, 2], "the rest fill the smallest teams");
    let team = |id: usize| table.game.players()[id - 1].team_id;
    assert_eq!((team(1), team(2)), (Some(3), Some(3)), "picks are kept");
    table.put(1, None);
    assert_eq!(table.sizes(), [3, 2, 2], "nobody is left out mid-game");
    table.game.join("Later");
    assert_eq!(table.sizes(), [3, 3, 2]);
}

#[test]
fn changing_the_number_of_teams_keeps_the_picks_that_still_fit() {
    let mut table = waiting(3, 3);
    for id in 1..=3 {
        table.put(id, Some(id));
    }
    table.teams(2);
    assert_eq!(table.sizes(), [1, 1]);
    assert_eq!(table.game.players()[2].team_id, None);
    table.teams(4);
    assert_eq!(table.sizes(), [1, 1, 0, 0]);
    let names: Vec<_> = table.tv().teams.into_iter().map(|t| t.name).collect();
    assert_eq!(names, ["Red", "Yellow", "Green", "Orange"]);
}

#[test]
fn after_a_shuffle_new_players_are_placed_straight_away() {
    let mut table = lobby(2, 4);
    table.game.join("Late");
    assert_eq!(table.sizes().iter().sum::<usize>(), 5);
    table.run(HostCommand::RemoveAllPlayers);
    table.game.join("Next party");
    assert_eq!(table.sizes(), [0, 0], "back to picking");
}

#[test]
fn a_game_saved_before_teams_were_always_there_still_works() {
    let mut saved = serde_json::to_value(&waiting(3, 3).game).unwrap();
    saved.as_object_mut().unwrap().remove("shuffled").unwrap();
    saved["teams"] = serde_json::json!([]);
    let mut game: Game = serde_json::from_value(saved).unwrap();
    game.sync_teams();
    assert_eq!(game.tv_view(0).teams.len(), 3);
}

#[test]
fn settings_stay_in_range() {
    let mut table = lobby(2, 2);
    let settings = Settings {
        team_count: 99,
        buzz_seconds: 0,
        answer_seconds: 60,
        play_intro_music: false,
    };
    table.run(HostCommand::UpdateSettings { settings });
    let expected = Settings {
        team_count: 10,
        buzz_seconds: 1,
        answer_seconds: 10,
        play_intro_music: false,
    };
    assert_eq!(table.host().settings, expected);
}

#[test]
fn buzzers_are_live_as_soon_as_the_clue_opens_with_no_countdown() {
    let mut table = playing(2, 6);
    table.open(0);
    table.wait(60_000);
    assert_eq!(table.closed(), None);
    assert!(table.buzz(1));
}

#[test]
fn only_the_first_buzz_wins_and_the_answer_timer_waits_for_the_host() {
    let mut table = playing(2, 6);
    let settings = Settings {
        team_count: 2,
        buzz_seconds: 5,
        answer_seconds: 8,
        play_intro_music: false,
    };
    table.run(HostCommand::UpdateSettings { settings });
    table.open(0);
    table.run(HostCommand::StartTimer);
    assert!(table.buzz(2));
    assert!(!table.buzz(1));
    table.wait(60_000);
    assert!(matches!(
        table.clue().step,
        ClueStep::Answering {
            team_id: 2,
            timer: None,
            time_up: false,
            ..
        }
    ));
    table.run(HostCommand::StartTimer);
    table.wait(1000);
    let ClueStep::Answering { timer, .. } = table.clue().step else {
        panic!()
    };
    assert_eq!(
        timer,
        Some(Timer {
            remaining_ms: 7000,
            duration_ms: 8000
        })
    );
}

#[test]
fn correct_adds_the_value_and_gives_that_team_control() {
    let mut table = playing(2, 6);
    table.open(7);
    table.buzz(1);
    table.judge(true);
    assert_eq!(table.score(1), 800);
    assert_eq!(table.tv().control_team_id, Some(1));
}

#[test]
fn incorrect_deducts_locks_out_the_team_and_reopens_for_the_rest() {
    let mut table = playing(3, 6);
    table.open(1);
    table.run(HostCommand::StartTimer);
    table.buzz(1);
    table.judge(false);
    assert_eq!(table.score(1), -200);
    assert!(!table.buzz(1));
    let other = table.member(2);
    assert!(
        !table.game.buzz(other, 1, 1),
        "a buzz from the last attempt is ignored"
    );
    assert!(!table.game.buzz(other, 2, 2), "so is one for another clue");
    assert_eq!(
        table.game.next_deadline(),
        None,
        "the countdown waits for the host"
    );
    assert!(table.buzz(2));
}

#[test]
fn the_clue_closes_when_every_team_with_players_has_missed() {
    let mut table = playing(3, 3);
    let empty = table.member(3);
    table.run(HostCommand::RemovePlayer { player_id: empty });
    table.open(1);
    for team_id in [1, 2] {
        assert_eq!(table.closed(), None);
        table.buzz(team_id);
        table.judge(false);
    }
    assert_eq!(table.closed(), Some(ClosedReason::AllMissed));
}

#[test]
fn buzzes_at_the_deadline_are_too_late() {
    let mut table = playing(2, 6);
    table.open(1);
    table.run(HostCommand::StartTimer);
    assert_eq!(table.game.next_deadline(), Some(table.now + 5000));
    table.now += 5000;
    assert!(!table.buzz(1));
    assert_eq!(table.closed(), Some(ClosedReason::TimeUp));
}

#[test]
fn a_timer_only_runs_out_once() {
    let mut table = playing(2, 6);
    table.open(1);
    table.run(HostCommand::StartTimer);
    assert!(!table.game.tick(table.now + 4999));
    assert!(table.game.tick(table.now + 5000));
    assert!(!table.game.tick(table.now + 5001));
}

#[test]
fn when_answer_time_runs_out_the_host_still_rules() {
    let mut table = playing(2, 6);
    table.open(1);
    table.buzz(1);
    table.run(HostCommand::StartTimer);
    table.wait(5000);
    assert!(matches!(
        table.clue().step,
        ClueStep::Answering {
            time_up: true,
            timer: None,
            ..
        }
    ));
    table.judge(true);
    assert_eq!(table.score(1), 200);
}

#[test]
fn undo_reverses_a_ruling_but_keeps_score_edits_made_since() {
    let mut table = playing(2, 6);
    let control = table.tv().control_team_id;
    table.open(1);
    table.buzz(1);
    table.judge(true);
    table.run(HostCommand::SetScore {
        team_id: 2,
        score: 50,
    });
    table.run(HostCommand::BackToBoard);
    assert!(table.host().can_undo);
    table.run(HostCommand::UndoRuling);
    assert_eq!((table.score(1), table.score(2)), (0, 50));
    assert_eq!(table.tv().control_team_id, control);
    assert!(matches!(
        table.clue().step,
        ClueStep::Answering { team_id: 1, .. }
    ));
    assert!(!table.tv().categories[0].cells[1].played);
    assert!(!table.host().can_undo);
}

#[test]
fn buzzes_from_before_an_undo_stay_stale() {
    let mut table = playing(3, 6);
    table.open(1);
    table.buzz(1);
    table.judge(false); // now on attempt 2
    table.run(HostCommand::UndoRuling);
    table.judge(false);
    let other = table.member(2);
    assert!(!table.game.buzz(other, 1, 2));
    assert!(table.buzz(2));
}

#[test]
fn the_tv_never_gets_the_answer_before_the_reveal() {
    let mut table = playing(2, 6);
    let answer = answer(23);
    let leaked = |table: &Table| {
        serde_json::to_string(&table.tv())
            .unwrap()
            .contains(&answer)
    };
    table.open(23);
    assert!(!leaked(&table));
    table.buzz(1);
    assert!(!leaked(&table));
    table.judge(false);
    assert!(!leaked(&table));
    table.run(HostCommand::SkipClue);
    assert!(!leaked(&table));
    table.run(HostCommand::RevealAnswer);
    assert!(leaked(&table));
}

#[test]
fn a_correct_ruling_reveals_the_answer_and_undo_hides_it_again() {
    let mut table = playing(2, 6);
    table.open(23);
    table.buzz(1);
    table.judge(true);
    assert_eq!(table.clue().answer, Some(answer(23)));
    table.run(HostCommand::UndoRuling);
    assert_eq!(table.clue().answer, None);
}

#[test]
fn a_clue_can_only_be_put_back_before_anyone_misses() {
    let mut table = playing(2, 6);
    table.open(3);
    table.run(HostCommand::PutBackClue);
    assert_eq!(table.tv().phase, Phase::Board);
    table.open(3);
    table.buzz(1);
    table.judge(false);
    table.run(HostCommand::PutBackClue);
    assert_eq!(table.clue().clue_id, 3);
}

#[test]
fn a_clue_can_only_be_played_once() {
    let mut table = playing(2, 6);
    table.open(3);
    table.run(HostCommand::SkipClue);
    table.run(HostCommand::BackToBoard);
    table.open(3);
    assert_eq!(table.tv().phase, Phase::Board);
}

#[test]
fn a_full_game_ends_by_itself_and_ties_share_the_win() {
    let mut table = playing(2, 6);
    for clue_id in 0..40 {
        table.open(clue_id);
        table.run(HostCommand::SkipClue);
        table.run(HostCommand::BackToBoard);
    }
    assert_eq!(
        table.tv().phase,
        Phase::GameOver {
            winner_team_ids: vec![1, 2]
        }
    );
}

#[test]
fn ending_early_picks_the_leader_even_with_negative_scores() {
    let mut table = playing(2, 6);
    table.run(HostCommand::SetScore {
        team_id: 1,
        score: -300,
    });
    table.run(HostCommand::SetScore {
        team_id: 2,
        score: -100,
    });
    table.run(HostCommand::EndGame);
    assert_eq!(
        table.tv().phase,
        Phase::GameOver {
            winner_team_ids: vec![2]
        }
    );
}

#[test]
fn a_new_game_keeps_the_players_until_the_host_removes_them() {
    let mut table = playing(2, 6);
    table.run(HostCommand::RemoveAllPlayers);
    assert_eq!(table.game.players().len(), 6, "not in the middle of a game");
    table.run(HostCommand::EndGame);
    table.run(HostCommand::NewGame);
    assert_eq!(table.tv().phase, Phase::Lobby);
    assert_eq!(table.sizes(), [0, 0]);
    assert_eq!(table.game.players().len(), 6);
    table.run(HostCommand::RemoveAllPlayers);
    assert!(table.game.players().is_empty());
}

#[test]
fn names_are_tidied_shortened_and_made_unique() {
    let mut game = Game::new(Board::sample());
    let mut name = |wanted: &str| {
        let id = game.join(wanted)?;
        game.players()
            .iter()
            .find(|p| p.id == id)
            .map(|p| p.name.clone())
    };
    assert_eq!(name("  Sam   Lee ").as_deref(), Some("Sam Lee"));
    assert_eq!(name("sam lee").as_deref(), Some("sam lee 2"));
    assert_eq!(name("   "), None);
    assert_eq!(
        name("A name that is far too long").as_deref(),
        Some("A name that is f")
    );
    assert_eq!(
        name("A name that is far too long").as_deref(),
        Some("A name that is 2")
    );
    game.rename(1, "SAM LEE");
    assert_eq!(
        game.players()[0].name,
        "SAM LEE",
        "your own name does not count as taken"
    );
}

#[test]
fn names_are_fixed_once_the_game_starts() {
    let mut table = playing(2, 6);
    table.game.rename(1, "New");
    assert_eq!(table.game.players()[0].name, "P0");
}

#[test]
fn phones_see_which_team_is_up_and_only_teams_still_in_can_buzz() {
    let mut table = playing(3, 6);
    let red = table.member(1);
    let mate = table
        .game
        .players()
        .iter()
        .rfind(|p| p.team_id == Some(1))
        .unwrap()
        .id;
    let yellow = table.member(2);
    assert_ne!(red, mate);
    let seen = |table: &Table| {
        [red, mate, yellow].map(|id| match table.phone(id) {
            PlayerPhase::Lobby => "lobby".to_owned(),
            PlayerPhase::Waiting => "waiting".to_owned(),
            PlayerPhase::Live { .. } => "live".to_owned(),
            PlayerPhase::Answering { team } => team.name,
        })
    };
    assert_eq!(seen(&table), ["waiting"; 3]);
    table.open(1);
    assert_eq!(seen(&table), ["live"; 3]);
    table.buzz(1);
    assert_eq!(seen(&table), ["Red"; 3]);
    table.judge(false);
    assert_eq!(seen(&table), ["waiting", "waiting", "live"]);
    table.buzz(2);
    assert_eq!(seen(&table), ["Yellow"; 3]);
    table.judge(true);
    assert_eq!(seen(&table), ["waiting"; 3]);
}

#[test]
fn a_removed_player_is_sent_back_to_the_join_screen() {
    let mut table = playing(2, 6);
    assert_eq!(table.game.player_view(Some(1)).me.unwrap().name, "P0");
    table.run(HostCommand::RemovePlayer { player_id: 1 });
    assert_eq!(table.game.player_view(Some(1)).me, None);
}

#[test]
fn phones_never_get_the_clue_or_its_answer() {
    let mut table = playing(2, 6);
    let answer = answer(23);
    let check = |table: &Table| {
        let text = table.clue().text;
        for player in table.game.players() {
            let sent = serde_json::to_string(&table.game.player_view(Some(player.id))).unwrap();
            assert!(!sent.contains(&answer) && !sent.contains(&text));
        }
    };
    table.open(23);
    check(&table);
    table.buzz(1);
    check(&table);
    table.judge(true);
    check(&table);
}

#[test]
fn clips_stop_for_a_buzz_and_report_errors() {
    let mut table = playing(2, 6);
    let has_clip = |clue_id: &u32| {
        let mut table = playing(2, 2);
        table.open(*clue_id);
        table.clue().media.is_some()
    };
    let clue_id = (0..40).find(has_clip).unwrap();
    table.open(clue_id);
    table.run(HostCommand::MediaControl {
        action: MediaAction::Restart,
    });
    assert_eq!(
        table.clue().playback,
        Playback {
            playing: true,
            restarts: 1,
            error: None
        }
    );
    table.buzz(1);
    assert!(!table.clue().playback.playing);
    let message = "Not found".to_owned();
    table.game.handle_tv(TvCommand::MediaError {
        clue_id: clue_id + 1,
        message: message.clone(),
    });
    assert_eq!(
        table.clue().playback.error,
        None,
        "that was for another clue"
    );
    table.game.handle_tv(TvCommand::MediaError {
        clue_id,
        message: message.clone(),
    });
    assert_eq!(table.clue().playback.error, Some(message));
}

/// The sample's $200 New Year's clue has an answer clip but no clip of its own.
const ANSWER_CLIP: u32 = 1;

#[test]
fn an_answer_clip_takes_over_at_the_reveal_and_waits_for_the_host() {
    let mut table = playing(2, 6);
    let play = HostCommand::MediaControl {
        action: MediaAction::Play,
    };
    table.open(ANSWER_CLIP);
    assert!(table.clue().answer_has_media);
    table.run(play.clone());
    assert!(!table.clue().playback.playing, "nothing to play yet");
    // It has the list of every file, but must not hear which one this is.
    let sent = serde_json::to_string(&table.tv().phase).unwrap();
    assert!(!sent.contains("/media/"), "{sent}");
    table.buzz(1);
    table.judge(true);
    assert_eq!(table.clue().media.unwrap().src, "/media/tune-1.m4a");
    assert!(!table.clue().playback.playing);
    table.run(play);
    assert!(table.clue().playback.playing);
    table.run(HostCommand::RevealAnswer);
    assert!(table.clue().playback.playing, "it is already revealed");
    table.run(HostCommand::UndoRuling);
    assert_eq!(table.clue().media, None);
    assert!(!table.clue().playback.playing);
}

#[test]
fn an_answer_clip_replaces_the_clues_own() {
    let sample = include_str!("../sample-board.json");
    let own = r#""media": { "kind": "audio", "src": "/media/tune-1.m4a" }"#;
    let both = format!(r#"{own}, "answerMedia": {{ "kind": "video", "src": "/media/end.mp4" }}"#);
    let mut table = lobby(2, 6);
    table.run(HostCommand::LoadBoard {
        name: "sample.json".to_owned(),
        json: sample.replace(&format!(", {own}"), &format!(", {both}")),
    });
    assert_eq!(table.host().board_error, None);
    table.start();
    table.open(8);
    table.run(HostCommand::MediaControl {
        action: MediaAction::Restart,
    });
    let message = "Not found".to_owned();
    let clue_id = 8;
    table
        .game
        .handle_tv(TvCommand::MediaError { clue_id, message });
    table.run(HostCommand::SkipClue);
    assert_eq!(table.clue().media.unwrap().src, "/media/tune-1.m4a");
    table.run(HostCommand::RevealAnswer);
    let clue = table.clue();
    assert_eq!(clue.media.unwrap().src, "/media/end.mp4");
    let fresh = Playback {
        playing: false,
        restarts: 0,
        error: None,
    };
    assert_eq!(
        clue.playback, fresh,
        "the first clip's error is not its own"
    );
}

#[test]
fn a_saved_game_comes_back_the_same() {
    let mut table = playing(3, 6);
    table.open(4);
    table.buzz(2);
    table.judge(false);
    table.run(HostCommand::StartTimer);
    let json = serde_json::to_string(&table.game).unwrap();
    let restored = Table {
        game: serde_json::from_str(&json).unwrap(),
        now: table.now,
    };
    assert_eq!(restored.host(), table.host());
    assert_eq!(restored.game.next_deadline(), table.game.next_deadline());
}

#[test]
fn a_clue_file_replaces_the_board_only_in_the_lobby() {
    let new = include_str!("../sample-board.json").replacen("New Year's Eve", "Mine", 1);
    let load = |table: &mut Table| {
        table.run(HostCommand::LoadBoard {
            name: "new.json".to_owned(),
            json: new.clone(),
        });
        table.tv().categories[0].title.clone()
    };
    assert_eq!(load(&mut playing(2, 2)), "New Year's Eve");
    assert_eq!(load(&mut lobby(2, 2)), "Mine");
}

#[test]
fn the_host_sees_which_clue_file_is_in_use() {
    let mut table = lobby(2, 2);
    let mut load = |name: &str, json: &str| {
        table.now += 1000;
        table.run(HostCommand::LoadBoard {
            name: name.to_owned(),
            json: json.to_owned(),
        });
        table.host().board_file.map(|f| (f.name, f.loaded_at))
    };
    let sample = include_str!("../sample-board.json");
    let mine = |at| Some(("mine.json".to_owned(), at));
    assert_eq!(load("bad.json", "{}"), None);
    assert_eq!(load("mine.json", sample), mine(3000.0));
    assert_eq!(load("bad.json", "{}"), mine(3000.0), "still the old clues");
    assert_eq!(load("mine.json", sample), mine(5000.0), "loaded again");
}

#[test]
fn a_game_saved_before_file_names_still_loads() {
    let table = playing(2, 6);
    let mut saved = serde_json::to_value(&table.game).unwrap();
    saved.as_object_mut().unwrap().remove("board_file").unwrap();
    let restored: Game = serde_json::from_value(saved).unwrap();
    assert_eq!(restored.host_view(table.now, false, false), table.host());
}

/// Clue 0 has a poll with 2 options, clue 1 one with 4, and clue 2 has none.
fn polling(table: &Table) -> Option<PollStep> {
    match table.host().game.phase {
        Phase::Clue { clue } => clue.poll.map(|p| p.step),
        _ => None,
    }
}

fn poll_on_phone(table: &Table, player_id: u32) -> Option<PlayerPoll> {
    table.game.player_view(Some(player_id)).poll
}

#[test]
fn a_poll_opens_only_after_a_correct_answer() {
    let mut table = playing(2, 4);
    table.open(0);
    let refused = |table: &mut Table, when: &str| {
        table.run(HostCommand::OpenPoll);
        assert_eq!(polling(table), Some(PollStep::Ready), "{when}");
        assert_eq!(table.clue().poll, None, "the TV is not told: {when}");
    };
    refused(&mut table, "before a buzz");
    table.buzz(1);
    refused(&mut table, "before the ruling");
    table.judge(false);
    refused(&mut table, "after a wrong answer");
    table.buzz(2);
    table.judge(false);
    refused(&mut table, "when everyone missed");
    table.run(HostCommand::RevealAnswer);
    refused(&mut table, "after revealing what nobody got");
    table.run(HostCommand::UndoRuling);
    table.judge(true);
    table.run(HostCommand::OpenPoll);
    assert_eq!(polling(&table), Some(PollStep::Open { votes: 0 }));

    let mut table = playing(2, 4);
    table.open(2);
    table.buzz(1);
    table.judge(true);
    table.run(HostCommand::OpenPoll);
    assert_eq!(polling(&table), None, "this clue has no poll");
    assert_eq!(poll_on_phone(&table, 1), None);
}

#[test]
fn everyone_gets_one_vote_and_results_wait_for_the_close() {
    let mut table = playing(2, 4);
    table.open(1);
    table.buzz(1);
    table.judge(true);
    table.run(HostCommand::OpenPoll);
    let id = poll_on_phone(&table, 1).unwrap().id;
    assert!(table.game.vote(1, id, 3));
    assert!(!table.game.vote(1, id, 3), "nothing changed");
    assert!(table.game.vote(1, id, 0), "a change of mind");
    assert!(table.game.vote(2, id, 0));
    assert!(table.game.vote(3, id, 2));
    assert!(!table.game.vote(4, id, 4), "no such option");
    assert!(!table.game.vote(4, id + 1, 0), "no such poll");
    assert!(!table.game.vote(99, id, 0), "no such player");
    assert_eq!(poll_on_phone(&table, 1).unwrap().choice, Some(0));
    assert_eq!(poll_on_phone(&table, 4).unwrap().choice, None);
    for poll in [polling(&table), table.clue().poll.map(|p| p.step)] {
        assert_eq!(poll, Some(PollStep::Open { votes: 3 }));
    }
    table.run(HostCommand::ClosePoll);
    let counts = vec![2, 0, 1, 0];
    for poll in [polling(&table), table.clue().poll.map(|p| p.step)] {
        assert_eq!(
            poll,
            Some(PollStep::Closed {
                counts: counts.clone()
            })
        );
    }
    assert!(!table.game.vote(4, id, 0), "too late");
    assert_eq!(poll_on_phone(&table, 1), None);
    // Asking again starts from nothing, and old votes do not count.
    table.run(HostCommand::OpenPoll);
    assert_eq!(polling(&table), Some(PollStep::Open { votes: 0 }));
    assert!(!table.game.vote(4, id, 0));
}

#[test]
fn a_poll_and_the_scoring_leave_each_other_alone() {
    let mut table = playing(2, 4);
    table.open(0);
    table.buzz(1);
    table.judge(true);
    table.run(HostCommand::OpenPoll);
    let id = poll_on_phone(&table, 1).unwrap().id;
    table.game.vote(2, id, 1);
    let open = Some(PollStep::Open { votes: 1 });
    assert_eq!((table.score(1), polling(&table)), (100, open.clone()));
    table.run(HostCommand::UndoRuling);
    assert_eq!((table.score(1), polling(&table)), (0, open.clone()));
    table.judge(true);
    table.run(HostCommand::ClosePoll);
    let closed = Some(PollStep::Closed { counts: vec![0, 1] });
    table.run(HostCommand::UndoRuling);
    assert_eq!((table.score(1), polling(&table)), (0, closed.clone()));
    table.judge(true);
    // The results survive going to the board and back.
    table.run(HostCommand::OpenPoll);
    assert_eq!(polling(&table), Some(PollStep::Open { votes: 0 }));
    table.run(HostCommand::BackToBoard);
    assert_eq!(poll_on_phone(&table, 1), None, "leaving the clue closes it");
    table.run(HostCommand::UndoRuling);
    let nobody = PollStep::Closed { counts: vec![0, 0] };
    assert_eq!(polling(&table), Some(nobody));
}

#[test]
fn buzzers_wait_for_a_poll_left_open_by_an_undo() {
    let mut table = playing(3, 3);
    table.open(0);
    table.buzz(1);
    table.judge(true);
    table.run(HostCommand::OpenPoll);
    table.run(HostCommand::UndoRuling);
    table.judge(false);
    table.run(HostCommand::StartTimer);
    table.wait(60_000);
    assert_eq!(table.closed(), None, "the timer cannot be started");
    assert!(!table.buzz(2));
    table.run(HostCommand::ClosePoll);
    assert!(table.buzz(2));
    let fresh = Some(PollStep::Ready);
    assert_eq!(polling(&table), fresh, "a new answer gets a new poll");
}

#[test]
fn a_removed_players_vote_goes_too_and_a_new_clue_starts_clean() {
    let mut table = playing(2, 4);
    table.open(0);
    table.buzz(1);
    table.judge(true);
    table.run(HostCommand::OpenPoll);
    let id = poll_on_phone(&table, 1).unwrap().id;
    table.game.vote(4, id, 0);
    table.run(HostCommand::RemovePlayer { player_id: 4 });
    assert_eq!(polling(&table), Some(PollStep::Open { votes: 0 }));
    table.run(HostCommand::BackToBoard);
    table.open(1);
    assert_eq!(polling(&table), Some(PollStep::Ready));
}

#[test]
fn a_game_saved_before_polls_still_loads() {
    let mut table = playing(2, 4);
    table.open(2);
    let mut saved = serde_json::to_value(&table.game).unwrap();
    for field in ["poll", "last_poll_id"] {
        saved.as_object_mut().unwrap().remove(field).unwrap();
    }
    for category in saved["board"]["categories"].as_array_mut().unwrap() {
        for clue in category["clues"].as_array_mut().unwrap() {
            clue.as_object_mut().unwrap().remove("poll").unwrap();
        }
    }
    let restored: Game = serde_json::from_value(saved).unwrap();
    assert_eq!(restored.host_view(table.now, false, false), table.host());
}

#[test]
fn a_bad_clue_file_says_what_is_wrong_and_changes_nothing() {
    let sample = include_str!("../sample-board.json");
    let mut table = lobby(2, 2);
    let before = table.tv();
    let mut error = |json: String| {
        table.run(HostCommand::LoadBoard {
            name: "bad.json".to_owned(),
            json,
        });
        assert_eq!(table.tv(), before);
        table.host().board_error.unwrap()
    };
    let typo = error(sample.replacen("\"answer\"", "\"anwser\"", 1));
    assert!(typo.contains("anwser") && typo.contains("line"), "{typo}");
    let path = error(sample.replacen("/media/", "media/", 1));
    assert!(path.contains("should start with"), "{path}");
    let lonely = error(sample.replacen("[\"Yes\", \"No\"]", "[\"Yes\"]", 1));
    assert!(lonely.contains("needs 2 to 6"), "{lonely}");
    let blank = error(sample.replacen("Should that answer count?", " ", 1));
    assert!(blank.contains("blank question"), "{blank}");
    let silent = error(sample.replacen("Everything here can be eaten or drunk.", " ", 1));
    assert!(silent.contains("blank instructions"), "{silent}");
    let short = error("{\"categories\": []}".to_owned());
    assert_eq!(short, "There are 0 categories, but the board needs 5.");
    table.run(HostCommand::LoadBoard {
        name: "sample.json".to_owned(),
        json: sample.to_owned(),
    });
    assert_eq!(table.host().board_error, None);
}

#[test]
fn the_intro_opens_the_game_and_the_host_moves_through_it() {
    let mut table = lobby(2, 4);
    let show = |table: &mut Table, index| table.run(HostCommand::ShowSlide { index });
    show(&mut table, 0);
    assert_eq!(table.tv().phase, Phase::Lobby, "not before the game");
    table.run(HostCommand::StartGame);
    let first = table.slide().unwrap();
    assert_eq!((first.index, first.count), (0, 15));
    assert_eq!(first.kind, SlideKind::Title);
    table.open(0);
    assert_eq!(table.slide().unwrap().index, 0, "no clues during the intro");
    assert_eq!(table.phone(1), PlayerPhase::Waiting);

    let titles = table.tv().categories.into_iter().map(|c| c.title);
    show(&mut table, 9);
    assert_eq!(table.slide().unwrap().kind, SlideKind::Transition);
    for (index, title) in (10..).zip(titles) {
        show(&mut table, index);
        let slide = table.slide().unwrap();
        assert_eq!((slide.kind, slide.title), (SlideKind::Category, title));
        assert!(slide.text.is_some());
    }
    show(&mut table, 15);
    assert_eq!(table.slide().unwrap().index, 14, "there is no such slide");
    table.run(HostCommand::EndIntro);
    assert_eq!(table.tv().phase, Phase::Board);

    show(&mut table, 3);
    assert_eq!(table.slide().unwrap().index, 3, "it can be shown again");
    table.run(HostCommand::EndIntro);
    table.open(0);
    show(&mut table, 0);
    assert_eq!(table.clue().clue_id, 0, "but not over a clue");
}

#[test]
fn undoing_a_ruling_or_ending_the_game_closes_the_intro() {
    let mut table = playing(2, 4);
    table.open(0);
    table.buzz(1);
    table.judge(true);
    table.run(HostCommand::BackToBoard);
    table.run(HostCommand::ShowSlide { index: 0 });
    table.run(HostCommand::UndoRuling);
    assert_eq!(table.clue().clue_id, 0);
    table.run(HostCommand::SkipClue);
    table.judge(true);
    table.run(HostCommand::BackToBoard);
    table.run(HostCommand::ShowSlide { index: 0 });
    table.run(HostCommand::EndGame);
    table.run(HostCommand::NewGame);
    table.run(HostCommand::EndIntro);
    assert_eq!(table.tv().phase, Phase::Lobby);
}

#[test]
fn the_intro_quotes_the_real_timers() {
    let mut table = lobby(2, 4);
    table.run(HostCommand::UpdateSettings {
        settings: Settings {
            team_count: 2,
            buzz_seconds: 7,
            answer_seconds: 9,
            play_intro_music: false,
        },
    });
    table.run(HostCommand::StartGame);
    let mut text = |index| {
        table.run(HostCommand::ShowSlide { index });
        table.slide().unwrap().text.unwrap()
    };
    assert!(text(4).contains("9-second timer"));
    assert!(text(7).contains("7-second timer"));
}

#[test]
fn intro_music_comes_from_the_clue_file_and_the_host_can_stop_it() {
    let playing = |table: &Table| match table.tv().phase {
        Phase::Intro { music_playing, .. } => music_playing,
        phase => panic!("expected the intro, not {phase:?}"),
    };
    let mut table = lobby(2, 4);
    assert_eq!(table.tv().intro_music, None, "the sample has none");
    let load = |table: &mut Table, src: &str| {
        let sample = include_str!("../sample-board.json");
        table.run(HostCommand::LoadBoard {
            name: "mine.json".to_owned(),
            json: sample.replacen('{', &format!("{{ \"introMusic\": \"{src}\","), 1),
        });
        table.host().board_error
    };
    assert!(load(&mut table, "tune.m4a").unwrap().contains("/media/"));
    assert_eq!(load(&mut table, "/media/tune.m4a"), None);
    let music = table.tv().intro_music;
    assert_eq!(music.as_deref(), Some("/media/tune.m4a"), "in the lobby");
    table.run(HostCommand::StartGame);
    assert!(!playing(&table), "off unless the host wants it");
    let set = |table: &mut Table, play_intro_music| {
        let settings = Settings {
            play_intro_music,
            ..table.host().settings
        };
        table.run(HostCommand::UpdateSettings { settings });
    };
    set(&mut table, true);
    assert!(playing(&table));
    table.run(HostCommand::ShowSlide { index: 4 });
    set(&mut table, false);
    assert!(!playing(&table), "the host can stop it");
    set(&mut table, true);
    table.run(HostCommand::EndGame);
    table.run(HostCommand::NewGame);
    table.run(HostCommand::StartGame);
    assert!(playing(&table), "settings carry over to the next game");
}

#[test]
fn the_tv_knows_every_file_before_the_game_starts() {
    let board = include_str!("../sample-board.json");
    let mut table = lobby(2, 4);
    table.run(HostCommand::LoadBoard {
        name: "mine.json".to_owned(),
        json: board.replacen('{', "{ \"introMusic\": \"/media/z.m4a\",", 1),
    });
    let media = table.tv().media;
    assert_eq!(media[0], "/media/z.m4a", "the intro comes first");
    let expected: std::collections::BTreeSet<_> = board
        .split('"')
        .filter(|text| text.starts_with("/media/"))
        .collect();
    assert!(!expected.is_empty());
    assert!(media[1..].iter().eq(expected), "{media:?}");
}

#[test]
fn a_random_team_picks_after_a_clue_nobody_got() {
    let mut table = playing(4, 8);
    table.open(0);
    table.buzz(1);
    table.judge(true);
    table.run(HostCommand::BackToBoard);
    assert_eq!(table.tv().control_team_id, Some(1));
    table.open(1);
    table.run(HostCommand::SkipClue);
    assert_eq!(table.tv().control_team_id, Some(1), "not until the board");
    table.run(HostCommand::BackToBoard);
    assert_eq!(table.tv().control_team_id, Some(3)); // 0.6 of the way through 4
    // Teams without players are left out.
    for player_id in [table.member(3), table.member(3)] {
        table.run(HostCommand::RemovePlayer { player_id });
    }
    for player in table.game.players().to_vec() {
        table.put(player.id, Some(2));
    }
    table.open(2);
    table.run(HostCommand::SkipClue);
    table.run(HostCommand::BackToBoard);
    assert_eq!(table.tv().control_team_id, Some(2));
}

#[test]
fn a_game_saved_before_the_intro_still_loads() {
    let table = playing(2, 4);
    let mut saved = serde_json::to_value(&table.game).unwrap();
    saved.as_object_mut().unwrap().remove("slide").unwrap();
    let settings = saved["settings"].as_object_mut().unwrap();
    settings.remove("playIntroMusic").unwrap();
    let board = saved["board"].as_object_mut().unwrap();
    board.remove("introMusic").unwrap();
    for category in saved["board"]["categories"].as_array_mut().unwrap() {
        category.as_object_mut().unwrap().remove("instructions");
    }
    let restored: Game = serde_json::from_value(saved).unwrap();
    assert_eq!(restored.host_view(table.now, false, false), table.host());
}

#[test]
fn messages_look_the_way_the_clients_expect() {
    let read = |json| serde_json::from_str::<HostCommand>(json).unwrap();
    assert_eq!(read(r#"{"type":"startTimer"}"#), HostCommand::StartTimer);
    assert_eq!(
        read(r#"{"type":"movePlayer","playerId":3,"teamId":1}"#),
        HostCommand::MovePlayer {
            player_id: 3,
            team_id: Some(1)
        }
    );
    let hello: Hello = serde_json::from_str(r#"{"role":"player","token":null}"#).unwrap();
    assert_eq!(hello, Hello::Player { token: None });
    let step = ClueStep::Closed {
        reason: ClosedReason::TimeUp,
        team_id: None,
        revealed: false,
    };
    assert_eq!(
        serde_json::to_string(&step).unwrap(),
        r#"{"kind":"closed","reason":"timeUp","teamId":null,"revealed":false}"#
    );
}

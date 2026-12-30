//! Fake players, for trying the game without a room full of phones. They are only
//! available when the TEST_PLAYERS variable is "true", which it is in development.

use jugaady_game::Game;
use jugaady_game::protocol::{ClueStep, HostCommand, Phase};

const NAMES: [&str; 50] = [
    "Maya", "Theo", "Priya", "Sam", "Jules", "Omar", "Nina", "Leo", "Zoe", "Kai", "Ravi", "Ella",
    "Marcus", "Ines", "Dev", "Tara", "Felix", "Aisha", "Noah", "Lena", "Hugo", "Mina", "Cole",
    "Anya", "Rafa", "Beth", "Yuki", "Dante", "Iris", "Owen", "Sofia", "Jin", "Clara", "Amir",
    "Tess", "Milo", "Freya", "Luis", "Nora", "Wes", "Pia", "Gabe", "Lucia", "Finn", "Rosa", "Eli",
    "Hana", "Max", "Vera", "Quinn",
];

pub fn handle(game: &mut Game, command: &HostCommand, has_phone: impl Fn(u32) -> bool) {
    match *command {
        HostCommand::AddTestPlayers { count } => {
            for _ in 0..count {
                let free = |name: &&str| game.players().iter().all(|p| p.name != *name);
                let Some(name) = NAMES.into_iter().find(free) else {
                    return;
                };
                game.join(name);
            }
        }
        HostCommand::TestBuzz { team_id } => {
            let Phase::Clue { clue } = game.tv_view(0).phase else {
                return;
            };
            let ClueStep::Live { attempt, .. } = clue.step else {
                return;
            };
            let ids: Vec<u32> = game
                .players()
                .iter()
                .filter(|p| !has_phone(p.id))
                .filter(|p| {
                    p.team_id
                        .is_some_and(|id| !clue.locked_out_team_ids.contains(&id))
                })
                .filter(|p| team_id.is_none() || p.team_id == team_id)
                .map(|p| p.id)
                .collect();
            let choice = (js_sys::Math::random() * ids.len() as f64) as usize;
            if let Some(&id) = ids.get(choice) {
                game.buzz(id, clue.clue_id, attempt);
            }
        }
        HostCommand::TestVotes => {
            let ids: Vec<u32> = game.players().iter().map(|p| p.id).collect();
            for id in ids.into_iter().filter(|&id| !has_phone(id)) {
                let Some(poll) = game.player_view(Some(id)).poll else {
                    return;
                };
                let option = js_sys::Math::random() * poll.options.len() as f64;
                game.vote(id, poll.id, option as u32);
            }
        }
        _ => {}
    }
}

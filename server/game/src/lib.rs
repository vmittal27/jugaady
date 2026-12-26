//! The rules of Juggardy, with no networking, clock or randomness of its own.

mod board;
mod game;
pub mod protocol;

pub use board::Board;
pub use game::Game;

//! The rules of Jugaady, with no networking, clock or randomness of its own.

mod board;
mod game;
mod intro;
pub mod protocol;

pub use board::Board;
pub use game::Game;

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use crate::protocol::Media;

pub const CATEGORIES: usize = 5;
pub const VALUES: [i32; 8] = [100, 200, 300, 400, 500, 600, 700, 800];
pub const CLUE_COUNT: usize = CATEGORIES * VALUES.len();

// Unknown fields are errors so that a typo in a clue file is not silently ignored.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Board {
    /// A sound file for the intro, such as "/media/intro.m4a".
    #[serde(default, rename = "introMusic")]
    pub intro_music: Option<String>,
    pub categories: Vec<Category>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Category {
    pub title: String,
    /// What the teams have to do, for the category's slide in the intro.
    #[serde(default)]
    pub instructions: Option<String>,
    /// From the lowest value to the highest.
    pub clues: Vec<Clue>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Clue {
    pub text: String,
    pub answer: String,
    #[serde(default)]
    pub media: Option<Media>,
    /// Takes over from `media` once the answer is revealed.
    #[serde(default, rename = "answerMedia")]
    pub answer_media: Option<Media>,
    /// Something the host can ask everyone's phones once a team has answered.
    #[serde(default)]
    pub poll: Option<Poll>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Poll {
    pub question: String,
    pub options: Vec<String>,
}

/// More than this does not fit on a phone or beside the clue on the TV.
const MAX_OPTIONS: usize = 6;

pub struct Found<'a> {
    pub category: &'a Category,
    pub clue: &'a Clue,
    pub value: i32,
}

impl Board {
    pub fn sample() -> Self {
        Self::parse(include_str!("../sample-board.json")).expect("the sample board is valid")
    }

    /// Reads a clue file. The error is written for the host to read.
    pub fn parse(json: &str) -> Result<Self, String> {
        let board: Board = serde_json::from_str(json).map_err(|e| e.to_string())?;
        if board.categories.len() != CATEGORIES {
            return Err(format!(
                "There are {} categories, but the board needs {CATEGORIES}.",
                board.categories.len()
            ));
        }
        if let Some(src) = &board.intro_music
            && !src.starts_with("/media/")
        {
            return Err(format!(
                "The intro music is \"{src}\", which should start with \"/media/\"."
            ));
        }
        for category in &board.categories {
            let title = &category.title;
            if category.clues.len() != VALUES.len() {
                return Err(format!(
                    "\"{title}\" has {} clues, but needs {}.",
                    category.clues.len(),
                    VALUES.len()
                ));
            }
            if (category.instructions.as_ref()).is_some_and(|text| text.trim().is_empty()) {
                return Err(format!("\"{title}\" has blank instructions."));
            }
            for (clue, value) in category.clues.iter().zip(VALUES) {
                if clue.text.trim().is_empty() || clue.answer.trim().is_empty() {
                    return Err(format!(
                        "\"{title}\" for ${value} has a blank clue or answer."
                    ));
                }
                for media in clue.media.iter().chain(&clue.answer_media) {
                    if !media.src.starts_with("/media/") {
                        return Err(format!(
                            "\"{title}\" for ${value} has the file \"{}\", which should start with \"/media/\".",
                            media.src
                        ));
                    }
                }
                if let Some(poll) = &clue.poll {
                    if !(2..=MAX_OPTIONS).contains(&poll.options.len()) {
                        return Err(format!(
                            "\"{title}\" for ${value} has a poll with {} options, but it needs 2 to {MAX_OPTIONS}.",
                            poll.options.len()
                        ));
                    }
                    let mut texts = poll.options.iter().chain([&poll.question]);
                    if texts.any(|text| text.trim().is_empty()) {
                        return Err(format!(
                            "\"{title}\" for ${value} has a poll with a blank question or option."
                        ));
                    }
                }
            }
        }
        Ok(board)
    }

    /// Every file the TV will need, with the first one it plays first. The rest are in
    /// name order, so that the list says nothing about which clue has which.
    pub fn media(&self) -> Vec<String> {
        let clues = self.categories.iter().flat_map(|c| &c.clues);
        let clips: BTreeSet<&String> = clues
            .flat_map(|c| c.media.iter().chain(&c.answer_media))
            .map(|m| &m.src)
            .filter(|src| Some(*src) != self.intro_music.as_ref())
            .collect();
        self.intro_music.iter().chain(clips).cloned().collect()
    }

    /// Clue IDs count down each category in turn: the first is 0-7, the second 8-15...
    pub fn find(&self, clue_id: u32) -> Option<Found<'_>> {
        let (column, row) = (
            clue_id as usize / VALUES.len(),
            clue_id as usize % VALUES.len(),
        );
        let category = self.categories.get(column)?;
        Some(Found {
            category,
            clue: category.clues.get(row)?,
            value: VALUES[row],
        })
    }
}

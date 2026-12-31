//! The slides that open the game: a title, how to play, then each category.

use crate::board::{Board, CATEGORIES};
use crate::protocol::{Settings, Slide, SlideKind};

/// The timers are written out from the settings, so the rules are always true.
fn rules(settings: &Settings) -> [(&'static str, String); 8] {
    let Settings {
        buzz_seconds,
        answer_seconds,
        ..
    } = settings;
    [
        (
            "The questions",
            "Each category contains 8 questions with dollar amounts from $100 to $800. \
             The higher the dollar amount, the harder the question. \
             To get a question correct, you must correctly describe what it is asking for."
                .to_owned(),
        ),
        (
            "Choosing a question",
            "Whoever got the last question correct gets to choose the next question. \
             If no one got the last question correct, or we’re at the beginning of the game, \
             the team that chooses is picked at random."
                .to_owned(),
        ),
        (
            "Buzzing in",
            "Regardless of who chooses the question, anyone may answer the question. \
             If you think you know the answer, press the buzzer on your phone. \
             If you ring in first, your team gets to attempt the question. \
             You may ring in any time after the question is finished being read."
                .to_owned(),
        ),
        (
            "Answering",
            format!(
                "You may discuss the answer with your teammates. However, if you take too long, \
                 we will start a {answer_seconds}-second timer, after which you must answer \
                 the question or your answer will be marked incorrect."
            ),
        ),
        (
            "Scoring",
            "If you get the answer right, we will add the points to your team’s score and move to \
             the next question. If you get it wrong or fail to respond, we will deduct those \
             same points."
                .to_owned(),
        ),
        (
            "Second chances",
            "If the team that rang in first is incorrect, all other teams will receive a second \
             chance to buzz in and answer the question to receive points."
                .to_owned(),
        ),
        (
            "Last call",
            format!(
                "This continues until all teams have rung in, or sufficient time passes with no \
                 one buzzing in. If that occurs, we will start a {buzz_seconds}-second timer. \
                 If no one buzzes in by then, no one gets the points and we move on."
            ),
        ),
        (
            "Winning",
            "Once all questions have been exhausted (or we become exhausted), whichever team \
             has the highest earnings wins the game."
                .to_owned(),
        ),
    ]
}

pub fn slides(board: &Board, settings: &Settings) -> Vec<Slide> {
    let title = (
        SlideKind::Title,
        "Jugaady".to_owned(),
        Some("Before we start, a quick run-through of the rules".to_owned()),
    );
    let transition = (
        SlideKind::Transition,
        "The categories".to_owned(),
        Some(format!(
            "Tonight you will be answering questions across {CATEGORIES} different categories, \
             and they are…"
        )),
    );
    let rules = rules(settings)
        .into_iter()
        .map(|(title, text)| (SlideKind::Rule, title.to_owned(), Some(text)));
    let categories = board.categories.iter().map(|category| {
        (
            SlideKind::Category,
            category.title.clone(),
            category.instructions.clone(),
        )
    });
    let all: Vec<_> = [title]
        .into_iter()
        .chain(rules)
        .chain([transition])
        .chain(categories)
        .collect();
    let count = all.len() as u32;
    (0..)
        .zip(all)
        .map(|(index, (kind, title, text))| Slide {
            index,
            count,
            kind,
            title,
            text,
        })
        .collect()
}

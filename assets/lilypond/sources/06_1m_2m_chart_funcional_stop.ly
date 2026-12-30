\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "Chart Funcional T–SD–D con Corte Rítmico (Stop)"
  subtitle = "I°–II° Medio · Cifra americana · Intro → A → STOP! → Coda"
  tagline = ##f
}

chartChords = \chordmode {
  c1 | f1 | g1:7 | c1 |
  a1:m | d1:m7 | g1:7 | c1 |
}

chartMelody = \fixed c' {
  \clef treble
  \key c \major
  \time 4/4
  \tempo 4 = 104

  \mark \markup { \box "Intro" }
  c4^\markup { \bold "T" } e g e |
  f4^\markup { \bold "SD" } a f d |
  \mark \markup { \box "A" }
  g4^\markup { \bold "D" } f e d |
  c4^\markup { \bold "T" } r r2 |

  e4^\markup { \bold "T" } a c' a |
  f4^\markup { \bold "SD" } a d' c' |
  \mark \markup { \box "STOP!" }
  b4^\markup { \bold "D" } r r2 |
  \mark \markup { \box "Coda" }
  c'4^\markup { \bold "T" } g e c \bar "|."
}

\score {
  <<
    \new ChordNames { \chartChords }
    \new Staff {
      \new Voice = "1" \chartMelody
    }
  >>
  \layout {
    \context {
      \Score
      \consists #ra-id-engraver
    }
  }
}

\score {
  \unfoldRepeats
  \new Staff {
    \new Voice = "1" \chartMelody
  }
  \midi { }
}

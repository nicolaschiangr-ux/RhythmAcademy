\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "Ensamble Híbrido: Cifrado Funcional, Cortes Stop y Coda"
  subtitle = "III°–IV° Medio · Intro → A · Groove → STOP! → Coda"
  tagline = ##f
}

hybridChords = \chordmode {
  c1:maj7 | a1:m7 | d1:m7 | g1:7 |
  bes1 | f1 | g1:7 | c1:maj7 |
}

hybridMelody = \fixed c' {
  \clef treble
  \key c \major
  \time 4/4
  \tempo 4 = 104

  \mark \markup { \box "Intro" }
  c4^\markup { \bold "I" } e8 g b4 g |
  a4^\markup { \bold "vi" } c'8 e' c'4 a |

  \mark \markup { \box "A · Groove" }
  f8^\markup { \bold "ii7" } a c' a f4 a8 c' |
  b4^\markup { \bold "V7" } r8 g d'4 b |

  \mark \markup { \box "STOP!" }
  bes4^\markup { \bold "bVII · STOP" } r4 r2 |
  a4^\markup { \bold "IV · STOP" } r4 f8 a c'4 |

  \mark \markup { \box "Coda" }
  b8^\markup { \bold "V7" } g d' b g4 b |
  c'4^\markup { \bold "I" } g8 e c2 \bar "|."
}

\score {
  <<
    \new ChordNames { \hybridChords }
    \new Staff {
      \new Voice = "1" \hybridMelody
    }
  >>
  \layout {
    \context {
      \Score
      \consists #ra-id-engraver
      \override RehearsalMark.padding = #2.2
      \override RehearsalMark.outside-staff-padding = #1.6
      \override MetronomeMark.padding = #1.8
      \override MetronomeMark.outside-staff-padding = #1.2
    }
    \context {
      \ChordNames
      \override VerticalAxisGroup.nonstaff-relatedstaff-spacing.padding = #1.2
    }
  }
}

\score {
  \unfoldRepeats
  \new Staff {
    \new Voice = "1" \hybridMelody
  }
  \midi { }
}

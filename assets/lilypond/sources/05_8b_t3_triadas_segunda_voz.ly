\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "Tríadas M/m, Progresión I–V–vi–IV y 2ª Voz en 3as"
  subtitle = "8° Básico · T3 · C – G – Am – F (Lead Sheet a 2 voces)"
  tagline = ##f
}

chordsProg = \chordmode {
  c1 | g1 | a1:m | f1 |
  c1 | g1 | a1:m | f2 g4 c |
}

melodyOne = \fixed c' {
  \clef treble
  \key c \major
  \time 4/4
  \tempo 4 = 96

  \mark \markup { \small "I" }
  e4 g g e |
  \mark \markup { \small "V" }
  g4 d d g |
  \mark \markup { \small "vi" }
  e4 a a e |
  \mark \markup { \small "IV" }
  f4 a c' a |

  g4 e g c' |
  b4 g d' b |
  c'4 a e' c' |
  a4 f g e \bar "|."
}

melodyTwo = \fixed c' {
  \clef treble
  \key c \major
  \time 4/4

  c4 e e c |
  d4 b, b, d |
  c4 e e c |
  c4 f a f |

  e4 c e g |
  g4 d b g |
  a4 e c' a |
  f4 c d c \bar "|."
}

\score {
  <<
    \new ChordNames { \chordsProg }
    \new StaffGroup <<
      \new Staff \with { instrumentName = "Voz 1" } {
        \new Voice = "1" \melodyOne
      }
      \new Staff \with { instrumentName = "2ª (3as)" } {
        \new Voice = "2" \melodyTwo
      }
    >>
  >>
  \layout {
    indent = 16\mm
    \context {
      \Score
      \consists #ra-id-engraver
    }
  }
}

\score {
  \unfoldRepeats
  <<
    \new Staff { \new Voice = "1" \melodyOne }
    \new Staff { \new Voice = "2" \melodyTwo }
  >>
  \midi { }
}

\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "Lectura Diatónica Do4–Do5, Semitonos y Síncopa"
  subtitle = "8° Básico · T1 · Metalófono cromático 25 notas (sin 6/8)"
  tagline = ##f
}

music = \fixed c' {
  \clef treble
  \key c \major
  \time 4/4
  \tempo 4 = 92

  c4 d e8 f g4 |
  e8 f4 e8 d4 c |
  e4 f g8 a b4 |
  b8 c'4 b8 a4 g |

  c'4 b8 c' a4 g |
  f8 e4 f8 g4 e |
  d4 e8 f4 g8 e4 |
  d4 e8 d c2 \bar "|."
}

\score {
  \new Staff {
    \new Voice = "1" \music
  }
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
    \new Voice = "1" \music
  }
  \midi { }
}

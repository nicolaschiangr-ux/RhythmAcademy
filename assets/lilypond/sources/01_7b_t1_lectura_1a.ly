\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "Lectura 1A — Compases Simples (2/4, 3/4, 4/4)"
  subtitle = "7° Básico · T1 · Pulso estable, negras, corcheas, blancas y silencios"
  tagline = ##f
}

music = \fixed c' {
  \clef treble
  \key c \major
  \tempo 4 = 88

  \time 2/4
  \mark \markup { \box "2/4" }
  c4 d |
  e8 d c r |

  \time 3/4
  \mark \markup { \box "3/4" }
  e4 f g |
  f8 e d4 r |
  e2 c4 |

  \time 4/4
  \mark \markup { \box "4/4" }
  c4 d e f |
  g8 f e d c4 r |
  e4 d c2 \bar "|."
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

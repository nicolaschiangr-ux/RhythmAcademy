\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "Contraste Binario (Cuartina 2/4) vs. Ternario (6/8)"
  subtitle = "7° Básico · T2 · Pentatónica (Do–Re–Mi–Sol–La) en 3 líneas"
  tagline = ##f
}

music = \fixed c' {
  \clef treble
  \key c \major
  \tempo 4 = 84

  \time 2/4
  \mark \markup { \box "Cuartina 2/4" }
  c4 d8 e |
  g16 e d c d4 |
  e16 g a g e8 d |
  c4 r |

  \time 6/8
  \mark \markup { \box "Ternario 6/8" }
  c8 d e g e d |
  e8 g a g4 r8 |
  a8 g e d e g |
  e4. c4. \bar "|."
}

\score {
  \new Staff \with {
    \override StaffSymbol.line-count = #3
  } {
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

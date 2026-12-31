\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "L5-01 Métricas Irregulares (5/8 y 7/8)"
  subtitle = "Nivel 5 · Agrupación aditiva 3+2 y 2+2+3 con cambios de tempo"
  tagline = ##f
}

music = \fixed c' {
  \clef percussion

  \time #'((3 2) . 8)
  \tempo 4 = 108
  b8->\mf[ b8 b8] b8->[ b8] |
  b4.-> b4 |

  \time #'((2 2 3) . 8)
  b8->^\markup { \italic "accelerando" }[ b8] b8->[ b8] b8->[ b8 b8] |
  \tempo 4 = 132
  b4-> b4 b4. |
  \tempo "subito" 4 = 84
  b8->[ b8] b4-> b8->[ b8 b8] \bar "|."
}

\score {
  \new Staff {
    \new Voice = "1" \music
  }
  \layout {
    \context {
      \Score
      \consists #ra-id-engraver
      \override MetronomeMark.padding = #1.8
      \override MetronomeMark.outside-staff-padding = #1.2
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

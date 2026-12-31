\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "L3-01 Dinámicas y Articulaciones"
  subtitle = "Nivel 3 · 4/4 · Reguladores, staccato, tenuto, acento, marcato, marcas A/B y digitación"
  tagline = ##f
}

music = \fixed c' {
  \clef percussion
  \time 4/4
  \tempo 4 = 100

  \mark \markup { \box "A" }
  b4-.-1\p\< b4---2 b4-.-3 b4->-4 |
  b4-^-5\f b4---3 b4-.-2 b4-^-1 |

  \mark \markup { \box "B" }
  b4->-4\ff\> b4---3 b4-.-2 b4-.-1 |
  b2---1\pp r2 \bar "|."
}

\score {
  \new Staff {
    \new Voice = "1" \music
  }
  \layout {
    \context {
      \Score
      \consists #ra-id-engraver
      \override RehearsalMark.padding = #2.2
      \override RehearsalMark.outside-staff-padding = #1.6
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

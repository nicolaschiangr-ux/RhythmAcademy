\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "Ensamble a Dos Voces Melódicas: Canon y Contramelodía"
  subtitle = "8° Básico · T3 · Voz 1 y Voz 2 en 3as y 6as (Mute/Solo independiente)"
  tagline = ##f
}

vozUno = \fixed c' {
  \clef treble
  \key c \major
  \time 4/4
  \tempo 4 = 92

  \mark \markup { \box "A · Canon" }
  e4 g a g |
  a4 c' b g |
  c'4 b a g |
  f4 a g2 |

  \mark \markup { \box "B · Contramelodía (3as y 6as)" }
  g4 e' d' c' |
  a4 c' b g |
  c'8 b a g a4 f |
  g4 b c'2 \bar "|."
}

vozDos = \fixed c' {
  \clef treble
  \key c \major
  \time 4/4

  r2 r2 |
  c4 e f e |
  a4 g f e |
  d4 f e2 |

  e4 g f e |
  f4 a g e |
  e4 c f d |
  e4 d c2 \bar "|."
}

\score {
  \new StaffGroup <<
    \new Staff \with { instrumentName = "Voz 1" } {
      \new Voice = "1" \vozUno
    }
    \new Staff \with { instrumentName = "Voz 2" } {
      \new Voice = "2" \vozDos
    }
  >>
  \layout {
    indent = 16\mm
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
  <<
    \new Staff { \new Voice = "1" \vozUno }
    \new Staff { \new Voice = "2" \vozDos }
  >>
  \midi { }
}

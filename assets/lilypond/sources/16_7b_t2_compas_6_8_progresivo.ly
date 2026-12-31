\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "Estudio Progresivo de 6/8: Pulso Compuesto y Saltillo"
  subtitle = "7° Básico · T2 · Negra con punto, tres corcheas y saltillo"
  tagline = ##f
}

music = \fixed c' {
  \clef treble
  \key c \major
  \time 6/8
  \tempo 4. = 64

  \mark \markup { \box "A · Pulso compuesto" }
  c4. e4. |
  g4. e4. |

  \mark \markup { \box "B · Tres corcheas" }
  c8 d e g e d |
  e8 g a g4. |

  \mark \markup { \box "C · Saltillo" }
  c8. d16 e8 g8. e16 d8 |
  e8. g16 a8 g4 r8 |

  \mark \markup { \box "D · Cierre" }
  a8 g e g8. e16 d8 |
  e4. c4. \bar "|."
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

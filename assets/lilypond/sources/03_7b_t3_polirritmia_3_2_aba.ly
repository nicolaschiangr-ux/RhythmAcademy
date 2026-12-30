\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "Polirritmia 3:2 y Transición a Clave de Sol (Forma ABA)"
  subtitle = "7° Básico · T3 · Voz 1 (3 pulsos) vs. Voz 2 (2 pulsos)"
  tagline = ##f
}

upperVoice = \fixed c' {
  \clef treble
  \key c \major
  \time 2/4
  \tempo 4 = 82

  \mark \markup { \box "A" }
  \tuplet 3/2 { g4 g g } |
  \tuplet 3/2 { a4 g e } |
  \tuplet 3/2 { g4 f e } |
  d2 |

  \mark \markup { \box "B" }
  \tuplet 3/2 { e4 f g } |
  \tuplet 3/2 { a4 g f } |

  \mark \markup { \box "A'" }
  \tuplet 3/2 { g4 g g } |
  e2 \bar "|."
}

lowerVoice = \fixed c' {
  \clef treble
  \key c \major
  \time 2/4

  c4 c |
  c4 d |
  c4 c |
  g,4 r |

  c4 e |
  d4 c |

  c4 c |
  c2 \bar "|."
}

\score {
  \new StaffGroup <<
    \new Staff \with { instrumentName = "Voz 1 (3)" } {
      \new Voice = "1" \upperVoice
    }
    \new Staff \with { instrumentName = "Voz 2 (2)" } {
      \new Voice = "2" \lowerVoice
    }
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
    \new Staff { \new Voice = "1" \upperVoice }
    \new Staff { \new Voice = "2" \lowerVoice }
  >>
  \midi { }
}

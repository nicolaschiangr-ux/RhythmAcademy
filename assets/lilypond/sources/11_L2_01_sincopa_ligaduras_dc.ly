\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "L2-01 Síncopa, Ligaduras y D.C. al Fine"
  subtitle = "Nivel 2 · 4/4 · Contratiempos, ligaduras entre compases y navegación D.C. al Fine"
  tagline = ##f
}

music = \fixed c' {
  \clef percussion
  \time 4/4
  \tempo 4 = 96

  \repeat segno 2 {
    b4\mf b8 b4 b8 r8 b8~ |
    b8[ b8] r8 b8 b2 |
    \volta 2 \fine
    \volta 1 {
      r8 b8 b4 r8 b8 b8[ b8~] |
      b8 b4 b8 b2 |
    }
  }
  \section
}

\score {
  \new Staff {
    \new Voice = "1" \music
  }
  \layout {
    \context {
      \Score
      \consists #ra-id-engraver
      \override JumpScript.padding = #1.8
      \override SectionLabel.padding = #1.8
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

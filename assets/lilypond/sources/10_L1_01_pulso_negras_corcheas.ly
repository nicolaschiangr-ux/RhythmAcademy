\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "L1-01 Pulso: Negras y Corcheas"
  subtitle = "Nivel 1 · 4/4 · Pulso estable, negras, corcheas, blanca y silencio de negra"
  tagline = ##f
}

music = \fixed c' {
  \clef percussion
  \time 4/4
  \tempo 4 = 92

  b4\mf b4 b4 b4 |
  b4 b4 b8[ b8] b4 |
  b4 r4 b8[ b8] b8[ b8] |
  b2 b8[ b8] b4 \bar "|."
}

syllables = \lyricmode {
  ta ta ta ta
  ta ta ti ti ta
  ta ti ti ti ti
  "ta-a" ti ti ta
}

\score {
  \new Staff {
    \new Voice = "1" \music
  }
  \addlyrics { \syllables }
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

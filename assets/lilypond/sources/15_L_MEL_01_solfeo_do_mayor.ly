\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "L-MEL-01 Solfeo Básico en Do Mayor"
  subtitle = "Melódico 1 · 4/4 · Lectura diatónica C4–A4–C4 con sílabas de solfeo"
  tagline = ##f
}

music = \fixed c' {
  \clef treble
  \key c \major
  \time 4/4
  \tempo 4 = 84

  c4\mf d4 e4 f4 |
  g4 a4 g4 e4 |
  c1 \bar "|."
}

solfeo = \lyricmode {
  Do Re Mi Fa
  Sol La Sol Mi
  Do
}

\score {
  \new Staff {
    \new Voice = "1" \music
  }
  \addlyrics { \solfeo }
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

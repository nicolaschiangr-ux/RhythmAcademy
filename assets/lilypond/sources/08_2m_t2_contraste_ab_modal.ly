\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "Contraste Estructural A→B con Intercambio Modal"
  subtitle = "II° Medio · T2 · bVII (B♭) · iv (Fm) · Dinámicas y corte (Stop)"
  tagline = ##f
}

modalChords = \chordmode {
  c1 | g1 | a1:m | f1 |
  bes1 | f1:m | g1:7 | c1 |
}

modalMelody = \fixed c' {
  \clef treble
  \key c \major
  \time 4/4
  \tempo 4 = 104

  \mark \markup { \box "A (I–V–vi–IV)" }
  e4\p g c' g |
  d4\< g b g |
  a4\mf e c' a |
  f4 a c' a |

  \mark \markup { \box "B (bVII – iv · STOP)" }
  bes4^\markup { \small \bold "bVII" }\f d' f' d' |
  c'4 aes^\markup { \small \bold "iv" } f aes |
  g4^\markup { \bold "STOP!" } r r2 |
  c'4\ff g e c \bar "|."
}

\score {
  <<
    \new ChordNames { \modalChords }
    \new Staff {
      \new Voice = "1" \modalMelody
    }
  >>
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
    \new Voice = "1" \modalMelody
  }
  \midi { }
}

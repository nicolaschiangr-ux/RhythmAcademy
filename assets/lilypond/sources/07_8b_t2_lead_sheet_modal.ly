\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "Lead Sheet Modal: Cápsula Dórico y Mixolidio"
  subtitle = "8° Básico · T2 · Re Dórico (6ªM) → Sol Mixolidio (7ªm)"
  tagline = ##f
}

leadChords = \chordmode {
  d1:m7 | g1:7 | d1:m7 | c2 g2 |
  g1:7 | f1 | c1 | g1 |
}

leadMelody = \fixed c' {
  \clef treble
  \time 4/4
  \tempo 4 = 100

  \key d \dorian
  \mark \markup { \box "A · Dórico (Re)" }
  d4^\markup { \small "3ªm" } f a b^\markup { \small \bold "6ªM" } |
  g4 b d' b |
  a4 f g d |
  e4 g d2 |

  \key g \mixolydian
  \mark \markup { \box "B · Mixolidio (Sol)" }
  g4 b d' f'^\markup { \small \bold "7ªm" } |
  c'4 a f a |
  e4 g c' g |
  b4 d' g2 \bar "|."
}

\score {
  <<
    \new ChordNames { \leadChords }
    \new Staff {
      \new Voice = "1" \leadMelody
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
    \new Voice = "1" \leadMelody
  }
  \midi { }
}

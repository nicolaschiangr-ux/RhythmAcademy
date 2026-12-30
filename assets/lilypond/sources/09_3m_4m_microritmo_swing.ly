\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "Estudio Comparativo: Cuantización Estricta vs. Swing (2:1)"
  subtitle = "III°–IV° Medio · Micro-ritmo, síncopa y análisis partitural"
  tagline = ##f
}

swingChords = \chordmode {
  c1:maj7 | a1:m7 | d1:m7 | g1:7 |
  c1:maj7 | a1:m7 | d1:m7 | g1:7 |
}

swingMelody = \fixed c' {
  \clef treble
  \key c \major
  \time 4/4
  \tempo 4 = 108

  \mark \markup { \box "A · Cuantización estricta (1:1)" }
  e8 g b g e4 g |
  a8 c' e' c' a4 e |
  f8 a c' a f4 a |
  g8 b d' f' b4 g |

  \mark \markup { \box "B · Swing explícito (2:1)" }
  \tuplet 3/2 { e4 g8 } \tuplet 3/2 { b4 g8 } e4 g |
  \tuplet 3/2 { a4 c'8 } \tuplet 3/2 { e'4 c'8 } a4 e |
  \tuplet 3/2 { f4 a8 } \tuplet 3/2 { c'4 a8 } f4 a |
  \tuplet 3/2 { g4 b8 } \tuplet 3/2 { d'4 f'8 } c'2 \bar "|."
}

\score {
  <<
    \new ChordNames { \swingChords }
    \new Staff {
      \new Voice = "1" \swingMelody
    }
  >>
  \layout {
    \context {
      \Score
      \consists #ra-id-engraver
      \override RehearsalMark.padding = #2.2
      \override RehearsalMark.outside-staff-padding = #1.6
      \override MetronomeMark.padding = #1.8
      \override MetronomeMark.outside-staff-padding = #1.2
    }
    \context {
      \ChordNames
      \override VerticalAxisGroup.nonstaff-relatedstaff-spacing.padding = #1.2
    }
  }
}

\score {
  \unfoldRepeats
  \new Staff {
    \new Voice = "1" \swingMelody
  }
  \midi { }
}

\version "2.26.0"
\include "ra_base.ily"

\header {
  title = "L4-01 Polirritmia a Dos Manos (3:2)"
  subtitle = "Nivel 4 · 4/4 · Independencia bimanual: Voz 1 (tresillos) vs. Voz 2 (binario)"
  tagline = ##f
}

upperVoice = \fixed c' {
  \clef percussion
  \time 4/4
  \tempo 4 = 88
  \override TupletBracket.bracket-visibility = ##t

  e'4\mf e'4 \tuplet 3/2 { e'4 e'4 e'4 } |
  \tuplet 3/2 { e'4 e'4 e'4 } \tuplet 3/2 { e'8 e'8 e'8 } e'4 |
  \tuplet 3/2 { e'8 e'8 e'8 } \tuplet 3/2 { e'8 e'8 e'8 } \tuplet 3/2 { e'4 e'4 e'4 } |
  e'4 r4 e'2 \bar "|."
}

lowerVoice = \fixed c' {
  \clef percussion
  \time 4/4

  f4 f4 f4 f4 |
  f4 f4 f8[ f8] f4 |
  f8[ f8] f8[ f8] f4 f4 |
  f2 f2 \bar "|."
}

\score {
  \new Staff \with { instrumentName = "Dos Manos" } <<
    \new Voice = "1" { \voiceOne \upperVoice }
    \new Voice = "2" { \voiceTwo \lowerVoice }
  >>
  \layout {
    indent = 18\mm
    \context {
      \Score
      \consists #ra-id-engraver
    }
  }
}

\score {
  \unfoldRepeats
  \new Staff <<
    \new Voice = "1" { \upperVoice }
    \new Voice = "2" { \lowerVoice }
  >>
  \midi { }
}

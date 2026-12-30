\version "2.26.0"

\include "ra_sync_engraver.ily"

#(set-global-staff-size 19)

\paper {
  #(set-paper-size "a4landscape")
  tagline = ##f
  indent = 0\mm
  short-indent = 0\mm
  left-margin = 8\mm
  right-margin = 8\mm
  top-margin = 6\mm
  bottom-margin = 6\mm
  ragged-last = ##f
  page-breaking = #ly:one-page-breaking
  system-system-spacing =
    #'((basic-distance . 13)
       (minimum-distance . 9)
       (padding . 3)
       (stretchability . 6))
  markup-system-spacing =
    #'((basic-distance . 10)
       (minimum-distance . 6)
       (padding . 2.5))
  fonts = #'(
    (serif . "serif")
    (sans . "sans-serif")
    (typewriter . "monospace")
  )
}

\version "2.26.0"

\paper {
  #(set-paper-size "letter")
  page-breaking = #ly:optimal-breaking
  left-margin = 14\mm
  right-margin = 14\mm
  top-margin = 14\mm
  bottom-margin = 14\mm
  indent = 0\mm
  short-indent = 0\mm
  ragged-last = ##f
  print-page-number = ##t
  print-first-page-number = ##t
  system-system-spacing =
    #'((basic-distance . 15)
       (minimum-distance . 11)
       (padding . 4)
       (stretchability . 6))
  markup-system-spacing =
    #'((basic-distance . 12)
       (minimum-distance . 8)
       (padding . 3))
  fonts = #'(
    (serif . "sans-serif")
    (sans . "sans-serif")
    (typewriter . "monospace")
  )
  bookTitleMarkup = \markup \sans {
    \column {
      \fill-line {
        \bold \fontsize #-1 \fromproperty #'header:institution
        \fontsize #-1 \fromproperty #'header:subject
      }
      \vspace #0.25
      \draw-hline
      \vspace #0.45
      \fill-line {
        \override #'(thickness . 1)
        \override #'(box-padding . 0.65)
        \box \column {
          \line {
            \bold "Nombre:" " ____________________________________   "
            \bold "Curso:" " ____________   "
            \bold "Fecha:" " ____/____/2027"
          }
          \vspace #0.25
          \line {
            \bold "Nivel:" " " \fromproperty #'header:levelTag
            "   |   "
            \bold "Puntaje:" " _____ / 100 pts"
            "   |   "
            \bold "Nota (2,0–7,0 · 60%):" " ________"
          }
        }
      }
      \vspace #0.65
      \fill-line { \bold \fontsize #3 \fromproperty #'header:title }
      \vspace #0.15
      \fill-line { \fontsize #0 \fromproperty #'header:subtitle }
      \vspace #0.25
      \fill-line { \italic \fontsize #-1 \fromproperty #'header:objective }
      \vspace #0.4
    }
  }
  oddHeaderMarkup = ##f
  evenHeaderMarkup = ##f
  oddFooterMarkup = \markup \sans \fontsize #-2 {
    \column {
      \draw-hline
      \vspace #0.15
      \fill-line {
        \fromproperty #'header:footerMotto
        \line { "Pág. " \fromproperty #'page:page-number-string }
      }
    }
  }
  evenFooterMarkup = \oddFooterMarkup
}

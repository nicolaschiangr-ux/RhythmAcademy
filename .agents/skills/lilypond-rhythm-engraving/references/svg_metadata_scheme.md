# Receta Verificada Scheme: `ra-id-engraver` (`output-attributes` SVG)

Validado en **GNU LilyPond 2.26.0 (Guile 3.0.11)** con `-dbackend=svg --svg -dno-point-and-click -dwarning-as-error` (emitió `18/18` nodos `data-ra-id` con racionales exactos `0/1`..`7/2`, tresillo `13/12`, `7/6`, silencio `3/2`, `0` enlaces `textedit://`, y MIDI desenrollado de `26` notas / `15.000 s` a 96 BPM).

```scheme
#(define (ra-moment->rational-str mom)
   (format #f "~a/~a"
           (ly:moment-main-numerator mom)
           (ly:moment-main-denominator mom)))

#(define (ra-id-engraver context)
   (let ((counter 0))
     (make-engraver
       (acknowledgers
         ((note-head-interface engraver grob source-engraver)
          (let* ((ctx (ly:translator-context engraver))
                 (mom (ly:context-current-moment ctx))
                 (bar (ly:context-property ctx 'currentBarNumber 0))
                 (ra-id (format #f "ra_m~a_~a" bar counter)))
            (set! counter (+ counter 1))
            (ly:grob-set-property! grob 'output-attributes
              `((data-ra-id . ,ra-id)
                (data-ra-measure . ,bar)
                (data-ra-onset . ,(ra-moment->rational-str mom))
                (data-ra-grace . ,(ly:moment-grace-numerator mom))))))
         ((rest-interface engraver grob source-engraver)
          (let* ((ctx (ly:translator-context engraver))
                 (mom (ly:context-current-moment ctx))
                 (bar (ly:context-property ctx 'currentBarNumber 0))
                 (ra-id (format #f "ra_rest_m~a_~a" bar counter)))
            (set! counter (+ counter 1))
            (ly:grob-set-property! grob 'output-attributes
              `((data-ra-id . ,ra-id)
                (data-ra-measure . ,bar)
                (data-ra-onset . ,(ra-moment->rational-str mom))
                (data-ra-kind . "rest")))))))))
```

**Nota empírica sobre articulaciones:** leer `(ly:event-property cause 'articulations '())` dentro de `note-head-interface` devolvió lista vacía `""` en la prueba canario `2.26.0`. Para etiquetar articulaciones (`staccato`, `accent`, etc.) en Fase 3, usar `listeners ((articulation-event engraver event) ...)` o el acknowledger `script-interface`.

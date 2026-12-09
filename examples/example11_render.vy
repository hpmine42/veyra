// Example 11 — the smallest project that renders end to end.
//
// Run:  npm run render -- examples/example11_render.vy --frame 45 --out out
//
// Everything here is drawn by the M1 CPU renderer: a gradient-free solid
// backdrop, a shape, and animated text whose easing is authored in Veyra.

import veyra.core
import veyra.video
import veyra.timeline
import veyra.text

project "Render Me" {
  resolution: 1280 x 720
  frameRate: 30 fps
  colorSpace: ColorSpace.SRGB
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 4 s }

  let base = tl.addTrack(kind: TrackKind.Video, name: "base")
  base.add(SolidLayer {
    color: Color.fromHex("#0d1b2a"),
    start: 0 s, duration: 4 s
  })

  // A ring of the accent colour, scaling and rotating with a back-ease.
  let accent = tl.addTrack(kind: TrackKind.Video, name: "accent")
  let disc = ShapeLayer {
    shape: Shape.circle(90),
    fill: Fill.solid(Color.fromHex("#ffb703")),
    start: 0 s, duration: 4 s,
    position: Vec2(640, 360)
  }
  disc.transform.scale = keyframes {
    at 0 s: Vec2(0.2, 0.2)
    at 500 ms: Vec2(1.0, 1.0)
    easing: Easing.OutBack
  }
  accent.add(disc)

  let titles = tl.addTrack(kind: TrackKind.Video, name: "titles")
  let heading = TextLayer {
    content: "Rendered by Veyra",
    font: Font { family: "Inter", size: 72, weight: 700 },
    color: Color.solid(1, 1, 1),
    alignment: Alignment.Center,
    start: 500 ms, duration: 3500 ms,
    position: Vec2(640, 520)
  }
  heading.transform.opacity = keyframes {
    at 500 ms: 0.0
    at 1 s: 1.0
    easing: Easing.InOutQuad
  }
  heading.transform.position.y = keyframes {
    at 500 ms: 560.0
    at 1 s: 520.0
    easing: Easing.OutCubic
  }
  titles.add(heading)

  return tl
}

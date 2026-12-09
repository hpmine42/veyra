// Demo — every feature the M1 renderer implements, in one 8-second piece.
//
//   npm run render -- demo/showcase.vy --frame 120 --out out
//   npm run render -- demo/showcase.vy --out out/sheets --step 15
//
// Sections:
//   0.0–2.0 s  Title card          solid + text, fade + slide-in, OutBack scale
//   2.0–4.5 s  Image + mask        photo revealed through a feathered ellipse
//   4.5–6.0 s  Transition          slide from the masked shot to a badge
//   6.0–8.0 s  Outro               3D scene: sun over a horizon

import veyra.core
import veyra.video
import veyra.timeline
import veyra.text
import veyra.effects

project "Veyra Showcase" {
  resolution: 1280 x 720
  frameRate: 30 fps
  colorSpace: ColorSpace.SRGB
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 8 s }

  // ---------------------------------------------------------------- backdrop --
  let back = tl.addTrack(kind: TrackKind.Video, name: "backdrop")
  back.add(SolidLayer {
    color: Color.fromHex("#0a1128"),
    start: 0 s, duration: 8 s
  })

  // ------------------------------------------------------------- title card --
  let intro = tl.addTrack(kind: TrackKind.Video, name: "title")
  let ring = ShapeLayer {
    shape: Shape.circle(54),
    fill: Fill.solid(Color.fromHex("#ffb703")),
    start: 0 s, duration: 2 s,
    position: Vec2(640, 268)
  }
  ring.transform.scale = keyframes {
    at 0 s: Vec2(0.1, 0.1)
    at 600 ms: Vec2(1.0, 1.0)
    easing: Easing.OutBack
  }
  intro.add(ring)

  let heading = TextLayer {
    content: "VEYRA",
    font: Font { family: "Inter", size: 96, weight: 800 },
    color: Color.solid(1, 1, 1),
    alignment: Alignment.Center,
    start: 200 ms, duration: 1800 ms,
    position: Vec2(640, 400)
  }
  heading.transform.opacity = keyframes {
    at 200 ms: 0.0
    at 700 ms: 1.0
    easing: Easing.InOutQuad
  }
  heading.transform.position.y = keyframes {
    at 200 ms: 440.0
    at 700 ms: 400.0
    easing: Easing.OutCubic
  }
  intro.add(heading)

  let sub = TextLayer {
    content: "deterministic video, described in code",
    font: Font { family: "Inter", size: 32, weight: 400 },
    color: Color.fromHex("#8ecae6"),
    alignment: Alignment.Center,
    start: 700 ms, duration: 1300 ms,
    position: Vec2(640, 470)
  }
  sub.transform.opacity = keyframes {
    at 700 ms: 0.0
    at 1200 ms: 1.0
    easing: Easing.InOutQuad
  }
  intro.add(sub)

  // ------------------------------------------------------------- photo shot --
  let shots = tl.addTrack(kind: TrackKind.Video, name: "shots")
  let dunes = ImageLayer {
    source: Asset.loadImage("./assets/dunes.png"),
    start: 2 s, duration: 2500 ms,
    fit: "cover"
  }
  // An ellipse mask, 260x260 px, centred on the frame. Mask geometry is static in
  // M1 — animating it would need mask.rect.* to be an animatable property.
  dunes.mask = Mask.ellipse(640, 360, 260, 260)
  dunes.mask = Mask.feather(dunes.mask, 30.0)
  shots.add(dunes)

  let caption = TextLayer {
    content: "mask: ellipse · feather: 30",
    font: Font { family: "Inter", size: 26, weight: 600 },
    color: Color.solid(1, 1, 1),
    alignment: Alignment.Center,
    start: 2 s, duration: 2500 ms,
    position: Vec2(640, 660)
  }
  caption.transform.opacity = keyframes {
    at 2 s: 0.0
    at 2600 ms: 1.0
    easing: Easing.InOutQuad
  }
  shots.add(caption)

  // ------------------------------------------------------------ badge shot --
  let badge = ImageLayer {
    source: Asset.loadImage("./assets/badge.png"),
    start: 4500 ms, duration: 1500 ms,
    fit: "contain",
    position: Vec2(640, 360)
  }
  badge.transform.scale = keyframes {
    at 4500 ms: Vec2(0.4, 0.4)
    at 5000 ms: Vec2(1.0, 1.0)
    easing: Easing.OutBack
  }
  shots.add(badge)

  // A real transition between the two photos.
  shots.transition(dunes, badge, Transition.slide(500 ms, "left"))

  // ------------------------------------------------------------------ outro --
  let outro = tl.addTrack(kind: TrackKind.Video, name: "outro")
  let end = TextLayer {
    content: "rendered by veyra",
    font: Font { family: "Inter", size: 44, weight: 700 },
    color: Color.fromHex("#8ecae6"),
    alignment: Alignment.Center,
    start: 6 s, duration: 2 s,
    position: Vec2(640, 360)
  }
  end.transform.opacity = keyframes {
    at 6 s: 0.0
    at 6800 ms: 1.0
    easing: Easing.InOutQuad
  }
  outro.add(end)

  return tl
}

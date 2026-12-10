# Veyra — skill for writing video programs

You write **Veyra** (`.vy`), a small statically typed language that describes a video
as a timeline of layers. A compiler checks your program and turns it into frames.

**Your job:** emit a complete, valid `.vy` file. Nothing else — no prose around it
unless asked, no partial snippets.

Veyra is deterministic: the same program always produces the same frames.

---

## 1. The shape of every program

```veyra
import veyra.core
import veyra.video
import veyra.timeline
import veyra.text

project "Name" {
  resolution: 1920 x 1080
  frameRate: 30 fps
  colorSpace: ColorSpace.SRGB
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 8 s }
  let track = tl.addTrack(kind: TrackKind.Video, name: "track")

  track.add(SolidLayer { color: Color.fromHex("#0d1b2a"), start: 0 s, duration: 8 s })

  return tl
}
```

Rules that are easy to get wrong:

- The project block is `project "Name" { ... }` — **no colon after the name**.
- `resolution: 1920 x 1080` uses a lowercase `x` as separator.
- Units are mandatory: `8 s`, `500 ms`, `30 fps`, `90 deg`. A bare number is not a duration.
- Statements need no semicolons; a newline ends them. Do not rely on `;`.
- The composition **must** `return tl`.
- `main: Main()` names the composition that gets rendered.

Imports are chosen by what you use:

| You need | Import |
|---|---|
| Timeline, tracks, project | `veyra.core`, `veyra.timeline` |
| Layers, colour, shapes, masks, transitions | `veyra.video` |
| Text and fonts | `veyra.text` |
| Effects | `veyra.effects` |
| Scene3D, camera, meshes, lights | `veyra.three` |

### Several files

A program can be split across files. Export from one, import in another:

```veyra
// lib.vy — a composition other files can use
import veyra.core
import veyra.timeline
import veyra.video

export composition Card(fill: string) {
  let tl = Timeline { frameRate: 30 fps, duration: 1 s }
  let t = tl.addTrack(kind: TrackKind.Video, name: "bg")
  t.add(SolidLayer { color: Color.fromHex(fill), start: 0 s, duration: 1 s })
  return tl
}
```

```veyra
// main.vy — uses it
import veyra.core
import veyra.timeline
import veyra.video
import { Card } from "./lib.vy"

project "Cards" {
  resolution: 1280 x 720
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  return Sequence { frameRate: 30 fps, compositions: [Card("#3d5a80"), Card("#e0a500")] }
}
```

The path is **relative to the importing file**, is a string, and must end in `.vy`.
A missing file is a compile error (`IMPORT_UNRESOLVED`), not a warning.

Most programs should stay in **one file**. Split only when the same composition is
reused in several projects, or when one file passes a few hundred lines. A single
file is what fits in an answer and what a reader can follow.

---

## 2. Layers

Every layer takes `start` and `duration`, and returns a clip that must be added to a
track with `track.add(...)`.

```veyra
// Full-frame colour
track.add(SolidLayer {
  color: Color.fromHex("#0d1b2a"),
  start: 0 s, duration: 8 s
})

// Text
let title = TextLayer {
  content: "Hello",
  font: Font { family: "Inter", size: 84, weight: 700 },
  color: Color.solid(1, 1, 1),
  alignment: Alignment.Center,
  start: 1 s, duration: 6 s,
  position: Vec2(960, 540)
}
track.add(title)

// Shape with fill and optional stroke
track.add(ShapeLayer {
  shape: Shape.circle(90),
  fill: Fill.solid(Color.fromHex("#ffb703")),
  stroke: Stroke.solid(Color.fromHex("#ffffff"), 4.0),
  start: 0 s, duration: 4 s,
  position: Vec2(960, 540)
})

// Image
track.add(ImageLayer {
  source: Asset.loadImage("./photo.png"),
  start: 0 s, duration: 6 s,
  fit: "cover"
})

// 3D scene
track.add(Scene3DLayer { scene: scene, start: 0 s, duration: 6 s })
```

Shapes: `Shape.rect(w, h, radius?)`, `Shape.ellipse(w, h)`, `Shape.circle(r)`,
`Shape.polygon(sides, radius)`.

Fills: `Fill.solid(color)`, `Fill.gradient(from, to, angle?)`.

Images: `fit` is `"cover"`, `"contain"`, `"fill"` or `"none"`.

**Track order is paint order.** The first track is behind, later tracks draw on top.
A title must go in a track added *after* the background track.

---

## 3. Colour

```veyra
Color.fromHex("#ffb703")
Color.solid(1, 1, 1)            // r, g, b in 0..1
Color.solid(1, 1, 1, 0.5)       // with alpha
```

Hex strings must be `#rgb`, `#rrggbb` or `#rrggbbaa`, with the `#`.

---

## 4. Animation — the part that matters

Animate a property by assigning `keyframes { ... }` to it:

```veyra
title.transform.opacity = keyframes {
  at 1 s: 0.0
  at 2 s: 1.0
  easing: Easing.InOutQuad
}
```

Rules:

- Each keyframe is `at <time>: <value>`. The `at` keyword is required.
- Times are absolute on the timeline, **not** relative to the clip start.
  A clip starting at `1 s` whose fade begins at `1 s` uses `at 1 s: 0.0`.
- `easing:` is one line for the whole animation, placed after the keyframes.
- Vectors need `Vec2(...)`; single numbers do not.

Animated properties:

| Property | Value type | Example |
|---|---|---|
| `transform.opacity` | number 0..1 | `at 0 s: 0.0` |
| `transform.position` | Vec2 | `at 0 s: Vec2(960, 540)` |
| `transform.position.x` | number | `at 0 s: 300.0` |
| `transform.position.y` | number | `at 0 s: 400.0` |
| `transform.scale` | Vec2 | `at 0 s: Vec2(0.5, 0.5)` |
| `transform.rotation` | number (radians) | `at 0 s: 0.0` |

`Easing` values: `Linear`, `InQuad`, `OutQuad`, `InOutQuad`, `InCubic`, `OutCubic`,
`InOutCubic`, `InBack`, `OutBack`, `InOutBack`, `InOutSine`, `Elastic`, `Bounce`, `Steps`.

Use `OutBack` for a springy entrance, `OutCubic` for a confident slide,
`InOutQuad` for fades, `Linear` for constant motion (scrolling, rotation).

---

## 5. Sequences — several scenes in one video

```veyra
import veyra.core
import veyra.video
import veyra.timeline

project "Three scenes" {
  resolution: 1280 x 720
  frameRate: 30 fps
  main: Main()
}

composition Card(title: string) {
  let tl = Timeline { frameRate: 30 fps, duration: 2 s }
  let t = tl.addTrack(kind: TrackKind.Video, name: "t")
  t.add(SolidLayer { color: Color.fromHex("#101820"), start: 0 s, duration: 2 s })
  return tl
}

composition Main() {
  let intro = Card("intro")
  let body = Card("body")
  let outro = Card("outro")
  return Sequence([intro, body, outro])
}
```

Each composition contributes its own `duration`; frames are concatenated, so this
program is 6 seconds long. `main` must name the composition that calls `Sequence`.

---

## 6. Transitions between two clips on the same track

```veyra
let first = SolidLayer { color: Color.fromHex("#1b263b"), start: 0 s, duration: 2 s }
let second = SolidLayer { color: Color.fromHex("#415a77"), start: 2 s, duration: 2 s }
track.add(first)
track.add(second)

track.transition(first, second, Transition.slide(600 ms, "left"))
```

Available: `Transition.fade(d)`, `Transition.dissolve(d)`, `Transition.wipe(d, dir)`,
`Transition.slide(d, dir)`, `Transition.zoom(d)`.

Direction is one of `"left"`, `"right"`, `"up"`, `"down"`.

---

## 7. Masks

```veyra
let img = ImageLayer {
  source: Asset.loadImage("./photo.png"),
  start: 0 s, duration: 6 s, fit: "cover"
}
img.mask = Mask.ellipse(960, 540, 400, 300)   // x, y = CENTRE of the mask
img.mask = Mask.feather(img.mask, 40.0)       // soft edge
track.add(img)
```

- `Mask.rect(x, y, w, h)`, `Mask.ellipse(x, y, w, h)` — `x, y` is the **centre** in
  frame pixels, `w, h` the size.
- `Mask.feather(mask, radius)` must wrap an existing mask; it narrows it.
- `Mask.invert(mask)` inverts it.
- Mask geometry is **static** — it cannot be animated.

---

## 8. Effects

```veyra
img.effects = [
  Effect.glow(intensity: 0.4, radius: 30.0),
  Effect.colorGrade(lift: Vec3(0.02, 0.0, 0.04), gamma: Vec3(1.0, 1.0, 1.0), gain: Vec3(1.1, 1.05, 1.0)),
  Effect.chromaticAberration(2.0)
]
```

Rendering support: `Effect.glow`, `Effect.colorGrade`, `Effect.colorCorrect`,
`Effect.chromaticAberration`, `Effect.noise`. Others parse and validate but draw
nothing — avoid `blur`, `sharpen`, `motionBlur` and `distortion` if you want pixels.

---

## 9. 3D

```veyra
let cam = Camera {
  position: Vec3(6, 2, 6),
  lookAt: Vec3(0, 0, 0),
  fov: 50.0
}

let scene = Scene3D {
  camera: cam,
  meshes: [
    Mesh { geometry: Geometry.sphere(1.5), material: Material { color: Color.fromHex("#3d5a80") } },
    Mesh {
      geometry: Geometry.plane(40, 40),
      material: Material { color: Color.fromHex("#1b263b") },
      transform: Transform {
        position: Vec3(0, -1.5, 0),
        rotation3: Vec3(Angle.deg(-90), 0, 0)
      }
    }
  ],
  lights: [
    Light.ambient(color: Color.solid(0.22, 0.24, 0.3), intensity: 0.6),
    Light.directional(color: Color.solid(1, 1, 1), intensity: 1.2, dir: Vec3(-1, -1, -1))
  ]
}
```

`Light.ambient` takes `(color, intensity)`. `Light.directional` takes
`(color, intensity, dir)`. Both `color` and `intensity` are required.

`Geometry.sphere(r)`, `Geometry.box(w, h, d)` and `Geometry.plane(w, h)` keep
their dimensions: the size you write is the size you get.

Two rules decide whether a 3D scene looks right:

- **A plane is vertical by default.** To make it a floor, rotate it -90° about x:
  `rotation3: Vec3(Angle.deg(-90), 0, 0)`. Without that it stands upright.
- **Make the floor big.** The camera usually sits 6–8 units away, so a 12-unit
  plane has its far edge behind the camera and the ground disappears. Use 30–40.

A scene with a static camera is a still image. To make it move, assign keyframes to
the camera **after** building it:

```veyra
let cam = Camera { position: Vec3(9, 3.5, 9), lookAt: Vec3(0, 0, 0), fov: 50.0 }
cam.position = keyframes {
  at 0 s: Vec3(9, 3.5, 9)
  at 2.5 s: Vec3(-9, 3.5, 9)
  at 5 s: Vec3(9, 3.5, 9)
  easing: Easing.InOutSine
}
```

An orbit reads best with a second object: a single centred sphere looks almost
identical from every angle, so the motion is invisible. Put something off-centre —
a smaller sphere, a box — and the rotation becomes obvious.

The frame itself is transparent. Add a `SolidLayer` on its own track first if the
sky should not be black.

The renderer projects each mesh as a lit outline — a sphere is a shaded disc, a
box a square, a plane a quad — not a mesh rasteriser with shadows. Depth order is
resolved, and the floor always draws first, so objects standing on it are never
painted over. Keep 3D to a few primitives; a whole model is out of scope.

---

## 10. Common mistakes (these are what usually fail)

| Mistake | Correct |
|---|---|
| `project "X" :` | `project "X" {` |
| `duration: 8` | `duration: 8 s` |
| `start: 0` | `start: 0 s` |
| keyframes relative to the clip | keyframes use **timeline** time |
| `at 2: 1.0` | `at 2 s: 1.0` |
| `at 0 s: 960, 540` | `at 0 s: Vec2(960, 540)` |
| missing `return tl` | every composition returns its timeline |
| text hidden behind the background | add the background track **first** |
| `Mask.ellipse(0, 0, w, h)` meaning top-left | `x, y` is the **centre** |
| animating `mask` geometry | masks are static — animate the clip instead |
| a `Geometry.plane` used as a floor with no rotation | a plane is vertical by default — add `rotation3: Vec3(Angle.deg(-90), 0, 0)` |
| a small floor (`Geometry.plane(12, 12)`) | the camera sits 6–8 units out, so the ground vanishes; use 30–40 |
| moving a camera with `position: Vec3(…) at 0 s: …` | assign keyframes after construction: `cam.position = keyframes { at 0 s: … }` |

Error codes you may see and what they mean:

| Code | Meaning |
|---|---|
| `PARSE_EXPECT` / `PARSE_PRIMARY` | syntax: check the line the message names |
| `UNKNOWN_IDENT` | a name that does not exist (typo, missing import) |
| `ARG_COUNT` | wrong number of arguments to a library call |
| `MISSING_FIELD` | a required struct field was omitted |
| `UNKNOWN_FIELD` | a struct field that does not exist |
| `UNIT_MISMATCH` | adding seconds to a plain number |
| `UNKNOWN_TYPE` | a type name that does not exist |
| `IR_SCHEMA` | the compiler produced invalid IR (report it, do not work around it) |

---

## 11. A complete, working example

```veyra
import veyra.core
import veyra.video
import veyra.timeline
import veyra.text

project "Title card" {
  resolution: 1920 x 1080
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 5 s }

  let back = tl.addTrack(kind: TrackKind.Video, name: "back")
  back.add(SolidLayer {
    color: Color.fromHex("#0d1b2a"),
    start: 0 s, duration: 5 s
  })

  let marks = tl.addTrack(kind: TrackKind.Video, name: "marks")
  let disc = ShapeLayer {
    shape: Shape.circle(70),
    fill: Fill.solid(Color.fromHex("#ffb703")),
    start: 0 s, duration: 5 s,
    position: Vec2(960, 470)
  }
  disc.transform.scale = keyframes {
    at 0 s: Vec2(0.1, 0.1)
    at 600 ms: Vec2(1.0, 1.0)
    easing: Easing.OutBack
  }
  marks.add(disc)

  let titles = tl.addTrack(kind: TrackKind.Video, name: "titles")
  let heading = TextLayer {
    content: "Hello, Veyra",
    font: Font { family: "Inter", size: 92, weight: 700 },
    color: Color.solid(1, 1, 1),
    alignment: Alignment.Center,
    start: 400 ms, duration: 4600 ms,
    position: Vec2(960, 620)
  }
  heading.transform.opacity = keyframes {
    at 400 ms: 0.0
    at 1100 ms: 1.0
    easing: Easing.InOutQuad
  }
  heading.transform.position.y = keyframes {
    at 400 ms: 660.0
    at 1100 ms: 620.0
    easing: Easing.OutCubic
  }
  titles.add(heading)

  return tl
}
```

---

## 12. Checklist before you answer

1. Project block present, resolution uses `x`, frameRate has `fps`, `main:` names the composition.
2. Every composition ends with `return tl`.
3. Every layer has `start` **and** `duration`, both with units.
4. Every animated property uses `keyframes { at <time>: <value> ... easing: ... }`
   with timeline-absolute times.
5. Background track added before the tracks whose content must be visible.
6. Only library names that appear in this document.
7. Mask centres, not top-left corners.
8. No `blur`/`sharpen`/`motionBlur`/`distortion` if the output must show them.

If you can run code, compile the result and fix any diagnostic rather than guessing.

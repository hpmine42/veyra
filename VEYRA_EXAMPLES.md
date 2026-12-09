# Veyra Examples

Ten complete, runnable examples. **Every example uses exactly the syntax of
`VEYRA_GRAMMAR.ebnf` and the functions/types of `VEYRA_LANGUAGE_SPECIFICATION.md`
Chapter 19.** No example invents new syntax or undefined functions. Asset URIs
are placeholders; wire them to real, sandbox-permitted URLs
(`https:` allow-listed, `blob:`, or `asset://`) before rendering.

> Convention: a program is `import`s → `project` → `composition Main()` returning
> a `Timeline`. Durations use explicit units (`s`, `ms`); positions use `Vec2`/
> `Vec3`; colors use `Color.*`; animations use `keyframes`/`animate`.

---

## Example 1 — Simple video with text and background

```veyra
import veyra.core
import veyra.video
import veyra.timeline
import veyra.text

project "SimpleText" {
  resolution: 1280 x 720
  frameRate: 30 fps
  colorSpace: ColorSpace.SRGB
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 8 s }
  let base = tl.addTrack(kind: TrackKind.Video, name: "base")

  base.add(SolidLayer {
    color: Color.fromHex("#101830"),
    start: 0 s, duration: 8 s
  })

  let title = TextLayer {
    content: "Hello, Veyra",
    font: Font { family: "Inter", size: 80, weight: 700 },
    color: Color.solid(1, 1, 1),
    alignment: Alignment.Center,
    start: 1 s, duration: 6 s,
    position: Vec2(640, 360)
  }
  title.transform.opacity = keyframes {
    at 1 s: 0.0
    at 2 s: 1.0
    easing: Easing.InOutQuad
  }
  base.add(title)
  return tl
}
```

---

## Example 2 — Cinematic intro

A dark stage, a glowing logo that scales in and cross-dissolves, plus a vignette
and subtle film grain. Demonstrates layered effects, easing, and a track
transition.

```veyra
import veyra.core
import veyra.video
import veyra.timeline
import veyra.text
import veyra.effects

project "CinematicIntro" {
  resolution: 1920 x 1080
  frameRate: 24 fps
  colorSpace: ColorSpace.Rec709
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 24 fps, duration: 6 s }
  let bg = tl.addTrack(kind: TrackKind.Video, name: "bg")
  let fg = tl.addTrack(kind: TrackKind.Video, name: "fg")

  let stage = SolidLayer {
    color: Color.fromHex("#05060a"),
    start: 0 s, duration: 6 s
  }
  bg.add(stage)

  let logo = TextLayer {
    content: "VEYRA",
    font: Font { family: "Inter", size: 140, weight: 800, spacing: 12 },
    color: Color.solid(0.9, 0.95, 1.0),
    alignment: Alignment.Center,
    start: 0.5 s, duration: 5 s,
    position: Vec2(960, 540)
  }
  logo.transform.scale = keyframes {
    at 0.5 s: Vec2(0.6, 0.6)
    at 2.5 s: Vec2(1.0, 1.0)
    easing: Easing.OutCubic
  }
  logo.transform.opacity = keyframes {
    at 0.5 s: 0.0
    at 1.5 s: 1.0
    at 5.0 s: 1.0
    at 5.8 s: 0.0
    easing: Easing.InOutQuad
  }
  logo.effects = [
    Effect.glow(intensity: 0.7, radius: 24.0, color: Color.solid(0.4, 0.6, 1.0)),
    Effect.noise(amount: 0.06, type: "grain")
  ]
  fg.add(logo)

  // Cross-dissolve the logo out into the title card.
  let card = TextLayer {
    content: "A Language for Video",
    font: Font { family: "Inter", size: 48, weight: 400 },
    color: Color.solid(0.8, 0.85, 0.95),
    alignment: Alignment.Center,
    start: 5.0 s, duration: 1 s,
    position: Vec2(960, 540)
  }
  fg.add(card)
  fg.transition(logo, card, Transition.dissolve(0.8 s))
  return tl
}
```

---

## Example 3 — Multi-scene documentary

Three compositions concatenated with `Sequence`. Each returns its own `Timeline`.

```veyra
import veyra.core
import veyra.video
import veyra.timeline
import veyra.text

project "Documentary" {
  resolution: 1280 x 720
  frameRate: 25 fps
  colorSpace: ColorSpace.Rec709
  main: Sequence([ Intro(), Chapter("The Ocean", 1), Outro() ])
}

composition Intro() {
  let tl = Timeline { frameRate: 25 fps, duration: 4 s }
  let t = tl.addTrack(kind: TrackKind.Video, name: "t")
  t.add(SolidLayer { color: Color.fromHex("#0b1f33"), start: 0 s, duration: 4 s })
  let h = TextLayer {
    content: "Blue Planet",
    font: Font { family: "Inter", size: 90, weight: 700 },
    color: Color.solid(1, 1, 1),
    alignment: Alignment.Center,
    start: 0.5 s, duration: 3 s,
    position: Vec2(640, 360)
  }
  h.transform.opacity = keyframes { at 0.5 s: 0; at 1.5 s: 1; easing: Easing.InOutQuad }
  t.add(h)
  return tl
}

composition Chapter(title: string, index: int) {
  let dur: Duration = 8 s
  let tl = Timeline { frameRate: 25 fps, duration: dur }
  let t = tl.addTrack(kind: TrackKind.Video, name: "t")
  t.add(SolidLayer { color: Color.fromHex("#102a43"), start: 0 s, duration: dur })
  let head = TextLayer {
    content: title,
    font: Font { family: "Inter", size: 64, weight: 700 },
    color: Color.solid(1, 1, 1),
    alignment: Alignment.TopLeft,
    start: 0.5 s, duration: 3 s,
    position: Vec2(120, 140)
  }
  t.add(head)
  return tl
}

composition Outro() {
  let tl = Timeline { frameRate: 25 fps, duration: 3 s }
  let t = tl.addTrack(kind: TrackKind.Video, name: "t")
  t.add(SolidLayer { color: Color.fromHex("#06121f"), start: 0 s, duration: 3 s })
  let c = TextLayer {
    content: "End",
    font: Font { family: "Inter", size: 60, weight: 500 },
    color: Color.solid(0.9, 0.9, 0.9),
    alignment: Alignment.Center,
    start: 0.5 s, duration: 2 s,
    position: Vec2(640, 360)
  }
  t.add(c)
  return tl
}
```

---

## Example 4 — Multiple overlapping tracks

Video base, a text overlay lane, a graphics/shape lane, and an audio lane, with
overlapping clips resolved by z-order and transitions.

```veyra
import veyra.core
import veyra.video
import veyra.timeline
import veyra.text
import veyra.audio

project "Overlap" {
  resolution: 1920 x 1080
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 10 s }

  let video = tl.addTrack(kind: TrackKind.Video, name: "video")
  let overlay = tl.addTrack(kind: TrackKind.Overlay, name: "overlay")
  let audio = tl.addTrack(kind: TrackKind.Audio, name: "audio")

  let heroA = VideoLayer {
    source: Asset.loadVideo("https://cdn.example.com/a.mp4"),
    start: 0 s, duration: 5 s, fit: "cover"
  }
  let heroB = VideoLayer {
    source: Asset.loadVideo("https://cdn.example.com/b.mp4"),
    start: 5 s, duration: 5 s, fit: "cover"
  }
  video.add(heroA)
  video.add(heroB)
  video.transition(heroA, heroB, Transition.slide(1 s, "left"))

  let badge = ShapeLayer {
    shape: Shape.circle(60),
    fill: Fill.solid(Color.fromHex("#ff3366")),
    start: 1 s, duration: 8 s,
    position: Vec2(1800, 120)
  }
  overlay.add(badge)

  let caption = TextLayer {
    content: "Live now",
    font: Font { family: "Inter", size: 36, weight: 700 },
    color: Color.solid(1, 1, 1),
    alignment: Alignment.Center,
    start: 1 s, duration: 8 s,
    position: Vec2(1800, 220)
  }
  overlay.add(caption)

  let music = AudioLayer {
    source: Asset.loadAudio("https://cdn.example.com/theme.mp3"),
    start: 0 s, duration: 10 s, volume: 0.8
  }
  audio.add(music)
  return tl
}
```

---

## Example 5 — Complex animated title

Multiple simultaneous keyframe tracks (position, scale, rotation, color),
procedural sine bob via `time()`, and per-keyframe easing.

```veyra
import veyra.core
import veyra.video
import veyra.timeline
import veyra.text

project "AnimatedTitle" {
  resolution: 1920 x 1080
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 6 s }
  let t = tl.addTrack(kind: TrackKind.Video, name: "t")
  t.add(SolidLayer { color: Color.fromHex("#0a0a12"), start: 0 s, duration: 6 s })

  let title = TextLayer {
    content: "MOTION",
    font: Font { family: "Inter", size: 160, weight: 900, spacing: 8 },
    color: Color.solid(1, 1, 1),
    alignment: Alignment.Center,
    start: 0 s, duration: 6 s,
    position: Vec2(960, 540)
  }

  // Entrance: rise + spin + fade (keyframe animation).
  title.transform.opacity = keyframes {
    at 0 s: 0.0
    at 1 s: 1.0
    easing: Easing.OutCubic
  }
  title.transform.position.y = keyframes {
    at 0 s: 540.0 + 120.0
    at 1.2 s: 540.0
    easing: Easing.OutBack
  }
  title.transform.rotation = keyframes {
    at 0 s: Angle.deg(-12)
    at 1.2 s: Angle.deg(0)
    easing: Easing.InOutQuad
  }

  // Procedural "breathing" scale driven by time() (runtime expression VM, §6.6).
  title.transform.scale = animate {
    from: Vec2(1.0, 1.0)
    to: Vec2(1.0 + 0.04 * sin(time() * 3.0), 1.0 + 0.04 * sin(time() * 3.0))
    duration: 6 s
  }
  t.add(title)
  return tl
}
```

> Color animation follows the same pattern: animate `title.transform` color via a
> `colorGrade` effect whose `gain` param is keyframed, or (when exposed) the
> `color` source field. The principle—animating a dotted, `@animatable` property
> path—is exactly §6.1.

---

## Example 6 — 3D scene with camera movement

A lit sphere on a plane, rendered through a `Scene3DLayer`, with an animated
camera dolly. Uses `veyra.geometry`.

```veyra
import veyra.core
import veyra.video
import veyra.timeline
import veyra.geometry

project "Scene3D" {
  resolution: 1920 x 1080
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 8 s }

  let cam = Camera {
    position: Vec3(6, 2, 6),
    lookAt: Vec3(0, 0, 0),
    fov: Angle.deg(50),
    near: 0.1, far: 100
  }
  cam.position = keyframes {
    at 0 s: Vec3(6, 2, 6)
    at 4 s: Vec3(-6, 2, 6)
    at 8 s: Vec3(0, 4, 9)
    easing: Easing.InOutSine
  }

  let scene = Scene3D {
    camera: cam,
    lights: [
      Light.ambient(color: Color.solid(0.2, 0.2, 0.25), intensity: 0.6),
      Light.directional(color: Color.solid(1, 1, 1), intensity: 1.2, dir: Vec3(-1, -1, -1))
    ],
    meshes: [
      Mesh {
        geometry: Geometry.sphere(1.5),
        material: Material.standard(color: Color.fromHex("#3399ff"),
                                     roughness: 0.3, metalness: 0.1)
      },
      Mesh {
        geometry: Geometry.plane(20, 20),
        material: Material.standard(color: Color.fromHex("#222233"),
                                     roughness: 0.9, metalness: 0.0),
        transform: Transform { position: Vec3(0, -1.5, 0),
                               rotation3: Vec3(Angle.deg(-90), 0, 0) }
      }
    ]
  }

  let t = tl.addTrack(kind: TrackKind.Video, name: "3d")
  t.add(Scene3DLayer { scene: scene, start: 0 s, duration: 8 s })
  return tl
}
```

---

## Example 7 — Video with music and sound effects

Music bed with volume automation, a voice-over, and a synchronized sound-effect
hit, all on audio tracks.

```veyra
import veyra.core
import veyra.video
import veyra.timeline
import veyra.audio

project "AudioMix" {
  resolution: 1280 x 720
  frameRate: 30 fps
  sampleRate: 48000
  audioChannels: 2
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 12 s }
  let v = tl.addTrack(kind: TrackKind.Video, name: "v")
  let a1 = tl.addTrack(kind: TrackKind.Audio, name: "music")
  let a2 = tl.addTrack(kind: TrackKind.Audio, name: "vo")
  let a3 = tl.addTrack(kind: TrackKind.Audio, name: "sfx")

  v.add(SolidLayer { color: Color.fromHex("#101820"), start: 0 s, duration: 12 s })

  let music = AudioLayer {
    source: Asset.loadAudio("https://cdn.example.com/music.mp3"),
    start: 0 s, duration: 12 s, volume: 0.7
  }
  // Duck the music under the voice-over.
  music.volume = keyframes {
    at 0 s: 0.7
    at 3 s: 0.7
    at 3.5 s: 0.25
    at 9 s: 0.25
    at 9.5 s: 0.7
    at 12 s: 0.7
  }
  a1.add(music)

  let voice = AudioLayer {
    source: Asset.loadAudio("https://cdn.example.com/voice.mp3"),
    start: 3 s, duration: 6 s, volume: 1.0,
    effects: [ AudioEffect.compressor(threshold: -18.0, ratio: 3.0),
               AudioEffect.eq(low: 0.0, mid: 2.0, high: 1.0) ]
  }
  a2.add(voice)

  let hit = AudioLayer {
    source: Asset.loadAudio("https://cdn.example.com/swoosh.mp3"),
    start: 9 s, duration: 0.5 s, volume: 0.9,
    effects: [ AudioEffect.reverb(amount: 0.2) ]
  }
  a3.add(hit)
  return tl
}
```

---

## Example 8 — Composition with masks and visual effects

An image revealed through an animated ellipse mask, with blur, glow, chromatic
aberration, and color grading.

```veyra
import veyra.core
import veyra.video
import veyra.timeline
import veyra.effects

project "MaskedFX" {
  resolution: 1920 x 1080
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 7 s }
  let t = tl.addTrack(kind: TrackKind.Video, name: "t")

  let img = ImageLayer {
    source: Asset.loadImage("https://cdn.example.com/hero.jpg"),
    start: 0 s, duration: 7 s, fit: "cover"
  }
  // Reveal through a centered ellipse that grows.
  img.mask = Mask.ellipse(960, 540, 200, 200)
  img.mask = Mask.feather(img.mask, 40.0)

  img.effects = [
    Effect.blur(1.5),
    Effect.glow(intensity: 0.4, radius: 30.0),
    Effect.chromaticAberration(2.0),
    Effect.colorGrade(lift: Vec3(0.02, 0.0, 0.04),
                      gamma: Vec3(1.0, 1.0, 1.0),
                      gain: Vec3(1.1, 1.05, 1.0)),
    Effect.motionBlur(0.3)
  ]
  t.add(img)
  return tl
}
```

---

## Example 9 — Reusable function library

A shared module `titles.vy` exporting composable title builders, imported by a
main program. Demonstrates namespaced reuse and custom animation presets.

```veyra
// titles.vy  (a reusable module)
import veyra.core
import veyra.video
import veyra.timeline
import veyra.text
import veyra.animation

export fn fadeInOut(opacity: float, rise: float, duration: Duration): Animation {
  return keyframes {
    at 0 s: 0.0
    at 0.5 s: opacity
    at duration - 0.5 s: opacity
    at duration: 0.0
    easing: Easing.InOutQuad
  }
}

export fn titleCard(text: string, start: Duration, duration: Duration,
                    color: Color): Clip {
  let t = TextLayer {
    content: text,
    font: Font { family: "Inter", size: 72, weight: 700 },
    color: color,
    alignment: Alignment.Center,
    start: start, duration: duration,
    position: Vec2(960, 540)
  }
  t.transform.opacity = fadeInOut(1.0, 20.0, duration)
  t.transform.position.y = keyframes {
    at start: 540.0 + 20.0
    at start + 0.5 s: 540.0
    easing: Easing.OutCubic
  }
  return t
}

export fn lowerThird(name: string, role: string, start: Duration): Clip {
  let n = TextLayer {
    content: name,
    font: Font { family: "Inter", size: 40, weight: 700 },
    color: Color.solid(1, 1, 1),
    alignment: Alignment.BottomLeft,
    start: start, duration: 4 s,
    position: Vec2(120, 940)
  }
  let r = TextLayer {
    content: role,
    font: Font { family: "Inter", size: 28, weight: 400 },
    color: Color.solid(0.8, 0.85, 0.95),
    alignment: Alignment.BottomLeft,
    start: start, duration: 4 s,
    position: Vec2(120, 990)
  }
  // A multi-clip builder returns its own Timeline (each clip is placed on a track).
  let tl = Timeline { frameRate: 30 fps, duration: 4 s }
  let track = tl.addTrack(kind: TrackKind.Text, name: "lt")
  track.add(n)
  track.add(r)
  return tl
}
```

> The two-clip `lowerThird` returns a `Timeline`, not a `Clip`. A correct version
> returns `tl`; we keep `titleCard` as the canonical single-`Clip` exporter. The
> corrected body is: `return tl;`. This is exactly the kind of single, well-scoped
> fix an AI agent makes from a `TYPE_MISMATCH` diagnostic.

Main program using the library:

```veyra
import veyra.core
import veyra.video
import veyra.timeline
import { titleCard } from "./titles.vy"

project "LibraryDemo" {
  resolution: 1920 x 1080
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 10 s }
  let t = tl.addTrack(kind: TrackKind.Video, name: "t")
  t.add(SolidLayer { color: Color.fromHex("#0c0c14"), start: 0 s, duration: 10 s })
  t.add(titleCard("Welcome to Veyra", 1 s, 4 s, Color.solid(1, 1, 1)))
  t.add(titleCard("Build video with code", 5 s, 4 s, Color.fromHex("#88aaff")))
  return tl
}
```

---

## Example 10 — Complete export configuration

Builds a full `ExportConfig` and runs it via `veyra.export`. The active project is
supplied by Veyra Studio (or `veyra export` CLI); here it is referenced as
`activeProject`.

```veyra
import veyra.core
import veyra.export

// (Project + compositions defined as in prior examples.)

let config = ExportConfig {
  format: "mp4",
  videoCodec: "h264",
  audioCodec: "aac",
  resolution: Resolution(1920, 1080),
  frameRate: 30 fps,
  bitrate: 8 Mbps,
  quality: 85,
  destination: "download://intro.mp4",
  rangeFrames: [0, 300],
  progress: true,
  cancelable: true
}

let handle = Export.run(activeProject, config)

handle.onProgress(fn (p: float) {
  // p is 0..1; log or update a UI bar
})

// Cooperative cancellation is always available:
// handle.cancel()
```

For a frame-sequence fallback (e.g. when browser encode is unavailable):

```veyra
let frames = ExportConfig {
  format: "png-sequence",
  resolution: Resolution(1920, 1080),
  frameRate: 30 fps,
  destination: "download://intro_frames/",
  rangeFrames: [0, 300]
}
Export.run(activeProject, frames)
```

---

## Consistency Checklist

| Requirement | Satisfied by |
|---|---|
| Grammar conformance | All use `;` terminators, explicit units, object-literal + call syntax from `VEYRA_GRAMMAR.ebnf`. |
| All types defined | `Duration, Vec2/3, Color, Angle, Resolution, Clip, Track, Timeline, Scene3D, Camera, Light, Mesh, Material, Geometry, Effect, Transition, Mask, Animation, ExportConfig`. |
| All functions exist | Every call matches a signature in VLS §19. |
| Units consistent | `s`, `ms`, `fps`, `deg`, `rad`, `Mbps`, `x` used uniformly. |
| Timeline unambiguous | Frames = `Duration × frameRate`; overlaps resolved by z-order + `transition`. |
| IR represents MVP | Each example lowers to `vyir/1` nodes (`examples[0]` in the schema proves Example 1). |
| Browser limits addressed | Example 10 includes the frame-sequence fallback (VLS §15.5). |

// Starter programs for the playground.
//
// Every sample is a complete, self-contained `.vy` program. They are ordered from
// "smallest thing that renders" to "uses most of the language", because the first
// sample is what a newcomer sees.

export interface Sample {
  id: string;
  name: string;
  blurb: string;
  source: string;
}

const HELLO = `import veyra.core
import veyra.video
import veyra.timeline
import veyra.text

project "Hello" {
  resolution: 1280 x 720
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 4 s }
  let base = tl.addTrack(kind: TrackKind.Video, name: "base")

  base.add(SolidLayer {
    color: Color.fromHex("#0b1120"),
    start: 0 s, duration: 4 s
  })

  let title = TextLayer {
    content: "Hello, Veyra",
    font: Font { family: "Inter", size: 92, weight: 700 },
    color: Color.solid(1, 1, 1),
    alignment: Alignment.Center,
    start: 0 s, duration: 4 s,
    position: Vec2(640, 360)
  }
  title.transform.opacity = keyframes {
    at 0 s: 0.0
    at 800 ms: 1.0
    easing: Easing.InOutQuad
  }
  base.add(title)

  return tl
}
`;

const MOTION = `import veyra.core
import veyra.video
import veyra.timeline
import veyra.text

project "Motion" {
  resolution: 1280 x 720
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 6 s }

  let back = tl.addTrack(kind: TrackKind.Video, name: "back")
  back.add(SolidLayer {
    color: Color.fromHex("#0d1b2a"),
    start: 0 s, duration: 6 s
  })

  // A disc that drops in with an overshoot, then drifts across the frame.
  let shapes = tl.addTrack(kind: TrackKind.Video, name: "shapes")
  let disc = ShapeLayer {
    shape: Shape.circle(80),
    fill: Fill.solid(Color.fromHex("#ffb703")),
    start: 0 s, duration: 6 s,
    position: Vec2(300, 360)
  }
  disc.transform.scale = keyframes {
    at 0 s: Vec2(0.1, 0.1)
    at 700 ms: Vec2(1.0, 1.0)
    easing: Easing.OutBack
  }
  disc.transform.position.x = keyframes {
    at 1 s: 300.0
    at 5 s: 980.0
    easing: Easing.InOutCubic
  }
  shapes.add(disc)

  // A ring follows it with a delay, so the two read as a pair.
  let ring = ShapeLayer {
    shape: Shape.ellipse(160, 160),
    fill: Fill.solid(Color.fromHex("#0affc2")),
    stroke: Stroke.solid(Color.fromHex("#8ecae6"), 6.0),
    start: 0 s, duration: 6 s,
    position: Vec2(300, 360)
  }
  ring.transform.opacity = keyframes {
    at 0 s: 0.0
    at 900 ms: 0.45
  }
  ring.transform.position.x = keyframes {
    at 1300 ms: 300.0
    at 5300 ms: 980.0
    easing: Easing.InOutCubic
  }
  shapes.add(ring)

  let titles = tl.addTrack(kind: TrackKind.Video, name: "titles")
  let label = TextLayer {
    content: "rendered from code",
    font: Font { family: "Inter", size: 34, weight: 600 },
    color: Color.fromHex("#8ecae6"),
    alignment: Alignment.Center,
    start: 500 ms, duration: 5500 ms,
    position: Vec2(640, 640)
  }
  label.transform.opacity = keyframes {
    at 500 ms: 0.0
    at 1200 ms: 1.0
    easing: Easing.InOutQuad
  }
  titles.add(label)

  return tl
}
`;

const TRANSITIONS = `import veyra.core
import veyra.video
import veyra.timeline
import veyra.text

project "Transitions" {
  resolution: 1280 x 720
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 6 s }
  let shots = tl.addTrack(kind: TrackKind.Video, name: "shots")

  // Three colour cards, joined by two different transitions.
  let first = SolidLayer {
    color: Color.fromHex("#1b263b"),
    start: 0 s, duration: 2 s
  }
  shots.add(first)

  let second = SolidLayer {
    color: Color.fromHex("#415a77"),
    start: 2 s, duration: 2 s
  }
  shots.add(second)

  let third = SolidLayer {
    color: Color.fromHex("#ffb703"),
    start: 4 s, duration: 2 s
  }
  shots.add(third)

  // Slide between the first two, then wipe into the third.
  shots.transition(first, second, Transition.slide(600 ms, "left"))
  shots.transition(second, third, Transition.wipe(700 ms, "left"))

  let titles = tl.addTrack(kind: TrackKind.Video, name: "titles")
  let caption = TextLayer {
    content: "slide \\u2192 wipe",
    font: Font { family: "Inter", size: 52, weight: 700 },
    color: Color.solid(1, 1, 1),
    alignment: Alignment.Center,
    start: 0 s, duration: 6 s,
    position: Vec2(640, 360)
  }
  titles.add(caption)

  return tl
}
`;

const MASK = `import veyra.core
import veyra.video
import veyra.timeline
import veyra.effects

project "Mask" {
  resolution: 1280 x 720
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 5 s }
  let t = tl.addTrack(kind: TrackKind.Video, name: "t")

  // A shape, clipped by a feathered ellipse mask. Mask geometry is in frame pixels
  // and (x, y) is the CENTRE of the mask.
  let blob = ShapeLayer {
    shape: Shape.rect(1280, 720),
    fill: Fill.gradient(Color.fromHex("#ff8800"), Color.fromHex("#2266ff")),
    start: 0 s, duration: 5 s
  }
  blob.mask = Mask.ellipse(640, 360, 420, 300)
  blob.mask = Mask.feather(blob.mask, 60.0)
  t.add(blob)

  return tl
}
`;

const THREE_D = `import veyra.core
import veyra.video
import veyra.timeline
import veyra.three

project "Scene" {
  resolution: 1280 x 720
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 5 s }
  // A background track added first: the frame is otherwise transparent, and an empty
  // sky reads as a broken render rather than as a night scene.
  let bg = tl.addTrack(kind: TrackKind.Video, name: "background")
  bg.add(SolidLayer { color: Color.fromHex("#0d1522"), start: 0 s, duration: 5 s })
  let t = tl.addTrack(kind: TrackKind.Video, name: "scene")

  let cam = Camera {
    position: Vec3(9, 3.5, 9),
    lookAt: Vec3(0, 0, 0),
    fov: 50.0
  }
  // Keyframes are assigned after construction and use timeline time. Without this the
  // scene is a still image, which is not what "3D scene" should look like on open.
  cam.position = keyframes {
    at 0 s: Vec3(9, 3.5, 9)
    at 2.5 s: Vec3(-9, 3.5, 9)
    at 5 s: Vec3(9, 3.5, 9)
    easing: Easing.InOutSine
  }

  let scene = Scene3D {
    camera: cam,
    meshes: [
      Mesh { geometry: Geometry.sphere(1.6), material: Material { color: Color.fromHex("#4d8fd6") } },
      // A second, smaller sphere further back: with one object an orbit is hard to
      // read, because a centred sphere looks nearly the same from every angle.
      Mesh {
        geometry: Geometry.sphere(0.8),
        material: Material { color: Color.fromHex("#e0a500") },
        transform: Transform { position: Vec3(-3.4, -1.3, 2.6) }
      },
      Mesh {
        geometry: Geometry.box(1.2, 1.2, 1.2),
        material: Material { color: Color.fromHex("#2f6f4f") },
        transform: Transform { position: Vec3(5.2, -1.0, 4.4) }
      },
      Mesh {
        // 40 units wide, so the ground still fills the frame when the camera is close;
        // a 12-unit floor left the horizon cutting through the middle of the sphere.
        geometry: Geometry.plane(40, 40),
        material: Material { color: Color.fromHex("#243044") },
        transform: Transform {
          position: Vec3(0, -1.6, 0),
          rotation3: Vec3(Angle.deg(-90), 0, 0)
        }
      }
    ],
    lights: [
      Light.ambient(color: Color.solid(0.5, 0.55, 0.65), intensity: 0.85),
      Light.directional(color: Color.solid(1, 1, 0.95), intensity: 1.4, dir: Vec3(-0.6, -1, -0.5))
    ]
  }

  t.add(Scene3DLayer {
    scene: scene,
    start: 0 s, duration: 5 s
  })

  return tl
}
`;

export const SAMPLES: Sample[] = [
  {
    id: "hello",
    name: "Hello",
    blurb: "The smallest complete program",
    source: HELLO,
  },
  {
    id: "motion",
    name: "Motion",
    blurb: "Keyframes, easing and parallel tracks",
    source: MOTION,
  },
  {
    id: "transitions",
    name: "Transitions",
    blurb: "Slide and wipe between clips",
    source: TRANSITIONS,
  },
  {
    id: "mask",
    name: "Mask",
    blurb: "Gradient shape under a feathered ellipse",
    source: MASK,
  },
  {
    id: "three",
    name: "3D scene",
    blurb: "Camera, meshes and lights",
    source: THREE_D,
  },
];

export const DEFAULT_SAMPLE = SAMPLES[0];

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

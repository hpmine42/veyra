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

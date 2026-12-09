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

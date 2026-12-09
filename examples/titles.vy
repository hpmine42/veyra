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

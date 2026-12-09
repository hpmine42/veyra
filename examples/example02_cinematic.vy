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

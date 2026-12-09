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

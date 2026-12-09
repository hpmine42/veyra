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

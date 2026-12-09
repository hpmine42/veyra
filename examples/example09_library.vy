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

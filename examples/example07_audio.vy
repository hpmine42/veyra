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

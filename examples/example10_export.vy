import veyra.core
import veyra.export

// (Project + compositions defined as in prior examples.)

let config = ExportConfig {
  format: "mp4",
  videoCodec: "h264",
  audioCodec: "aac",
  resolution: Resolution(1920, 1080),
  frameRate: 30 fps,
  bitrate: 8 Mbps,
  quality: 85,
  destination: "download://intro.mp4",
  rangeFrames: [0, 300],
  progress: true,
  cancelable: true
}

let handle = Export.run(activeProject, config)

handle.onProgress(fn (p: float) {
  // p is 0..1; log or update a UI bar
})

// Cooperative cancellation is always available:
// handle.cancel()

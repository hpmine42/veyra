import veyra.core
import veyra.video
import veyra.timeline
import veyra.geometry

project "Scene3D" {
  resolution: 1920 x 1080
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 8 s }

  let cam = Camera {
    position: Vec3(6, 2, 6),
    lookAt: Vec3(0, 0, 0),
    fov: Angle.deg(50),
    near: 0.1, far: 100
  }
  cam.position = keyframes {
    at 0 s: Vec3(6, 2, 6)
    at 4 s: Vec3(-6, 2, 6)
    at 8 s: Vec3(0, 4, 9)
    easing: Easing.InOutSine
  }

  let scene = Scene3D {
    camera: cam,
    lights: [
      Light.ambient(color: Color.solid(0.2, 0.2, 0.25), intensity: 0.6),
      Light.directional(color: Color.solid(1, 1, 1), intensity: 1.2, dir: Vec3(-1, -1, -1))
    ],
    meshes: [
      Mesh {
        geometry: Geometry.sphere(1.5),
        material: Material.standard(color: Color.fromHex("#3399ff"),
                                     roughness: 0.3, metalness: 0.1)
      },
      Mesh {
        // 60 units: the camera orbits within 6-9 units of the origin, so a smaller
        // plane shows its edge in frame and the horizon ends abruptly.
        geometry: Geometry.plane(60, 60),
        material: Material.standard(color: Color.fromHex("#222233"),
                                     roughness: 0.9, metalness: 0.0),
        transform: Transform { position: Vec3(0, -1.5, 0),
                               rotation3: Vec3(Angle.deg(-90), 0, 0) }
      }
    ]
  }

  let t = tl.addTrack(kind: TrackKind.Video, name: "3d")
  t.add(Scene3DLayer { scene: scene, start: 0 s, duration: 8 s })
  return tl
}

# pixleswallpapers

Animated pixel-art live wallpapers for Windows. Every scene is drawn by hand-written code on a canvas, frame by frame, and reacts to the music you play.

![Rooftop](previews/rooftop-night.png)

| Lake | Snow | Tokyo |
|---|---|---|
| ![Lake](previews/lake-night.png) | ![Snow](previews/snow-night.png) | ![Tokyo](previews/tokyo-night.png) |

## Scenes

- **Lake**: a cabin by a lake at night, aurora, moon path on the water, fireflies.
- **Snow**: the same valley in winter with falling snow and gusts of wind.
- **Tokyo**: a night skyline with a lit tower, neon signs, cars and trains on the bridge, a river and a lantern boat.
- **Rooftop (فوق السطح)**: a white-haired figure in a red scarf sits on a rooftop ledge, looking down at a 3D pixel city. Drifting fog, a helicopter with a searchlight, traffic, flickering windows, hair and scarf moving in the wind.

## Features

- Runs behind the desktop icons on every monitor, with a different scene per monitor.
- Smooth motion: scenes are drawn at full resolution with an integer pixel scale, and moving things snap to real pixels.
- Stops drawing on a monitor that is covered by a maximized or fullscreen window, so it costs almost nothing while you work or play.
- **Music effects**: the app listens to what your speakers play (WASAPI loopback, nothing is recorded or sent anywhere) and splits it into bass, mids and highs with a beat detector. Each scene reacts: city lights swell with the bass, windows flash on beats, the aurora rises, rings cross the water. Off / normal / strong in the app.
- A small picker window to choose scenes, pause, and turn on start with Windows.

![Music effects](previews/rooftop-bass.png)

## How it works

- `src/pixleswallpapers.cs`: one C# file (.NET Framework 4, no packages). It runs a tiny local HTTP server on `127.0.0.1`, opens Microsoft Edge in app mode, and parents that window under the desktop (WorkerW) so it sits behind the icons. It also reads the audio level and sends it to the page with Server-Sent Events.
- `web/`: the scenes in plain JavaScript, no libraries. `pxw-core.js` has the frame loop, pixel scaling and audio smoothing; `night.js`, `tokyo.js` and `rooftop.js` are the scenes; `app.html` is the picker.

## Build

Needs Windows 10/11, Microsoft Edge, and Python with Pillow (for the icon).

```powershell
.\build.ps1
.\app\pixleswallpapers.exe
```

`build.ps1` compiles with the `csc.exe` that ships with Windows and copies `web/` next to the exe.

To look at a scene in a browser without the app, serve the `web/` folder and open `scene.html?scene=lake` (or `snow`, `tokyo`, `rooftop`).

## License

MIT

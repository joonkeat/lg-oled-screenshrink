# ScreenShrink

**Hide damaged edges on an LG OLED TV by shrinking the picture a few pixels.**

ScreenShrink is a small app for rooted LG webOS TVs. It makes the whole picture slightly smaller and surrounds it with a thin black border. On an OLED, black means those pixels are simply switched off, so any damage along the edge of the panel stops being visible.

## Why I made this

My LG OLED started showing dark, wavy patches along the top and bottom edges of the screen after only about 420 hours of use. This is edge delamination. It's a known problem on several LG OLED generations, and it usually creeps in slowly from the edges. A new panel costs a big chunk of what a new TV does, and the set was already out of warranty.

The damage was only a few millimetres deep, so I didn't need a new TV. I just needed the picture to stop a little short of the edges. The TV has no setting for that: every zoom and aspect option makes the picture bigger, never smaller. So I wrote one.

With a 12-pixel border at the top and bottom, the damage is effectively invisible, and you lose about 1 inch of screen diagonal on a 55" set.

## What it does

- Shrinks **everything**: the home screen, menus, settings, live TV, and streaming apps like Netflix and YouTube
- Keeps the aspect ratio, so nothing gets stretched
- Lets you choose which edges to protect (top, bottom, both, all four, or each edge separately) and by how much
- Applies itself automatically every time the TV starts
- Shows a *Keep / Revert* prompt after every change and reverts on its own if you don't answer, so you can't lock yourself out
- Includes test patterns (solid colours and an edge ruler) to measure how deep the damage goes

## Screenshots

The settings screen, as you see it on the TV. Everything is driven with the remote's arrow keys.

![Main screen](docs/screenshots/1-main.png)

You can protect each edge separately if the damage isn't even.

![Custom edges](docs/screenshots/2-custom-edges.png)

After you press Apply, the picture comes back on an edge ruler with a *Keep / Revert* prompt. If you do nothing, it reverts on its own.

![Keep or revert](docs/screenshots/4-keep-or-revert.png)

The edge ruler (lines every 10 px) and solid-colour test patterns help you measure how deep the damage goes.

| Edge ruler | Solid colour |
|---|---|
| ![Edge ruler](docs/screenshots/3-edge-ruler.png) | ![Test pattern](docs/screenshots/5-test-pattern.png) |

*Screenshots are rendered at the TV's 1920×1080 UI resolution with sample settings.*

| Before | After |
|---|---|
| ![Before](docs/screenshots/8-before-shrink.png) | ![After](docs/screenshots/9-after-shrink.png) |

## Tested on

| TV | webOS | Status |
|---|---|---|
| LG OLED55A1PTA (A1, 2021) | 6.5.3 (webOS 6) | Works: home, menus, live TV, Netflix, YouTube (my TV) |
| LG OLED55C1PSA (C1, 2021) | webOS 6 | Works, confirmed by [u/marodr](https://www.reddit.com/user/marodr/) ([Reddit](https://www.reddit.com/r/LGOLED/s/gppZ2bMNtm)) |
| LG OLED55CX6LA (CX, 2020) | webOS 5, firmware 04.63.25 | Works, confirmed by [@Mesyme](https://github.com/Mesyme); HDMI fixed in 2.5.0 ([#1](https://github.com/joonkeat/lg-oled-screenshrink/issues/1)) |
| LG OLED55B9SLA (B9, 2019) | webOS 4.10.2 | Works: home, menus, HDMI. Confirmed by [@theobch](https://github.com/theobch) (his fix) and [@LePovType64](https://github.com/LePovType64) (2.8.0) ([#2](https://github.com/joonkeat/lg-oled-screenshrink/issues/2), [#4](https://github.com/joonkeat/lg-oled-screenshrink/pull/4)) |
| LG OLED55C97LA (C9, 2019) | webOS 4.9.5 | Works, confirmed by [@bastiHST90](https://github.com/bastiHST90) on 2.8.0 ([#2](https://github.com/joonkeat/lg-oled-screenshrink/issues/2)) |

> **webOS 4 (2019 models):** the Magic Remote can stop working if the picture is resized in the first minutes after power-on, while the remote is still connecting. So on webOS 4, ScreenShrink applies your size **3 minutes after power-on**, and asks you to wait if you press Apply earlier. If the pointer ever gets stuck anyway, turn the TV off and on and wait a few minutes before applying. See [#5](https://github.com/joonkeat/lg-oled-screenshrink/issues/5).

All TVs need root via the webOS Homebrew Channel, ideally with SSH enabled.

Other LG OLEDs from 2019 onwards may well work, but I can't promise that. If you try it on another model, please open an issue and say how it went.

## What you need

- **A rooted LG webOS TV with the [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel) installed and root access working.** ScreenShrink can't work without root. See [rootmy.tv](https://rootmy.tv) and the [webosbrew](https://www.webosbrew.org) community for how to root your TV, if your firmware allows it.
- **SSH access to the TV** (strongly recommended). You don't need it day to day, but it's your way back if something ever goes wrong.

## Installing

1. Download `com.joonkeat.screenshrink_2.8.3_all.ipk` from the `dist` folder.
2. Copy it to the TV and install it:
   ```sh
   scp com.joonkeat.screenshrink_2.8.3_all.ipk root@<tv-ip>:/tmp/
   ssh root@<tv-ip> 'luna-send -i -f luna://com.webos.appInstallService/dev/install \
     "{\"id\":\"com.ares.defaultName\",\"ipkUrl\":\"/tmp/com.joonkeat.screenshrink_2.8.3_all.ipk\",\"subscribe\":true}"'
   ```
   You can also install it with webOS Dev Manager or any other tool you normally use for homebrew `.ipk` files.
3. Open **ScreenShrink** from the app list once. On first launch it asks the Homebrew Channel to give its background service root access. Do this again after every reinstall.

> **Upgrading from 2.7.1 or older?** The app ID changed from `org.homebrew.screenshrink` to `com.joonkeat.screenshrink`, so the new version installs as a separate app. Open it once, and your settings and start-at-boot carry over. Then press **Remove old ScreenShrink** to uninstall the old one.

## Using it

Everything works with the normal TV remote.

1. **Find out how deep the damage is.** Press the **yellow** button to open the test pattern, then use ◀ ▶ to switch to the *Edge ruler*. It draws a line every 10 pixels in from each edge, so you can read off how far the damage reaches.
2. **Pick the edges and the border size.** *Protect edges* chooses which sides (e.g. *Top + bottom*); *Border size* chooses how many pixels. Start small; 12 px was enough for me.
3. **Press Apply.** The screen goes black for about 10 seconds while webOS redraws itself at the new size. That's normal.
4. **Confirm.** When the picture comes back, you'll see a ruler screen and a pop-up asking *Keep this size?* Press **Keep**. If you don't press anything within 45 seconds, it goes back to how it was.

To turn it off, press the **red** button (or *Full screen*) in the app.

After that you can forget about it. At every power-on the screen blinks once as ScreenShrink applies your size. Waking from standby needs nothing.

If the damage spreads over time, just come back and make the border a few pixels bigger.

## If something goes wrong

Over SSH, the `screenshrink.sh` script in `tools/` can put everything back:

```sh
sh screenshrink.sh off      # full screen now, and don't apply at boot
sh screenshrink.sh on       # turn it back on
sh screenshrink.sh get      # show the current size
sh screenshrink.sh reset    # full screen now (stays on for next boot)
```

The size is only applied when the TV's display system starts, so unplugging the TV and plugging it back in always gives you a working picture.

To uninstall, remove the app from the TV, then delete `/var/lib/webosbrew/init.d/screenshrink`.

## Reporting a problem

Please [open an issue](https://github.com/joonkeat/lg-oled-screenshrink/issues/new/choose) and attach a **TV report**. webOS differs a lot between models and years, and the report shows exactly how yours works.

- In the app: open **Diagnostics**. The report is saved on the TV as `/tmp/screenshrink-info.txt`.
- Or over SSH:
  ```sh
  sh /media/developer/apps/usr/palm/services/com.joonkeat.screenshrink.service/collect-info.sh
  scp root@<tv-ip>:/tmp/screenshrink-info.txt .
  ```

The report only reads information, and it removes your serial number, MAC and IP addresses and device IDs before saving, so it's safe to post publicly.

## How it works

webOS draws everything through one compositor (LG's *surface manager*). When the compositor starts, it reads its output size from a config setting, `com.webos.surfacemanager.compositorGeometry`. It only reads it at startup, so changing it while the TV is running does nothing on its own.

ScreenShrink writes a smaller size to that setting and restarts the compositor, which then draws everything inside that smaller, centred rectangle. A few things I learned along the way:

- The size you give (`WxH`) is centred automatically. The `+X+Y` part shifts it away from the centre rather than setting the top-left corner.
- If the size isn't 16:9, webOS scales the picture to fit and pins it to the left, leaving an ugly gap on the right. That's why ScreenShrink always keeps 16:9.
- Most apps follow the compositor, but YouTube sets its own full-screen video window. ScreenShrink watches for that and moves the video back inside the border.
- The video output service reports positions in 4K panel pixels but expects new positions in 1920×1080 screen pixels, which took a while to figure out.

Nothing on the system partition is modified. Everything ScreenShrink changes lives in normal writable settings and the Homebrew Channel's startup folder.

## Building from source

You only need Python 3 and Pillow (for the icons). No LG SDK is required.

```sh
python3 build.py
```

The new `.ipk` ends up in `dist/`.

| Folder | What's in it |
|---|---|
| `app/` | The settings screen you see on the TV |
| `service/` | The background service that applies the size, runs at boot and fixes streaming video |
| `tools/screenshrink.sh` | SSH helper for checking and resetting |
| `tools/lsm-test.sh` | The test script I used to work out how the compositor behaves |
| `build.py` | Packages everything into an `.ipk` |

## Before you send the TV for repair

If you ever want LG to look at the panel, put the TV back to stock first: run `sh screenshrink.sh off`, uninstall your homebrew apps, and factory reset. A rooted TV may give the technician a reason to refuse warranty or goodwill repairs.

Also, if your TV is still under warranty, or the damage appeared after very few hours like mine did, it's worth asking LG about a repair before you settle for a workaround.

## Disclaimer

This is a hobby project, shared in case it helps someone else with the same problem. It changes how your TV's display system starts up, and it needs a rooted TV, which LG doesn't support. It worked well on my TV, but I can't guarantee it will on yours. Use it at your own risk.

ScreenShrink only hides the damage; it doesn't stop it spreading.

## Thanks

- [u/marodr](https://www.reddit.com/user/marodr/), for being the first to confirm ScreenShrink works on another model, an LG C1 55" (OLED55C1PSA)
- [@theobch](https://github.com/theobch), for working out how to shrink the picture on webOS 4 and contributing it ([#4](https://github.com/joonkeat/lg-oled-screenshrink/pull/4))
- [@bastiHST90](https://github.com/bastiHST90) (C9) and [@LePovType64](https://github.com/LePovType64) (B9), for patiently testing every webOS 4 build, sending detailed TV reports, and confirming that 2.8.0 works on their TVs
- [@Mesyme](https://github.com/Mesyme), for testing on an LG CX and tracking down the HDMI position fix ([#1](https://github.com/joonkeat/lg-oled-screenshrink/issues/1))
- Everyone on r/LGOLED who tested, reported back and shared their results
- [webosbrew](https://www.webosbrew.org) and the openlgtv community, for the Homebrew Channel and for making rooted webOS TVs possible at all
- [rootmy.tv](https://rootmy.tv)

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## Support

If ScreenShrink saved your TV, or just saved you a trip to the repair shop, you can buy me a coffee. It's never expected, but always appreciated.

<p align="center">
  <a href="https://www.buymeacoffee.com/joonkeat"><img src="https://img.buymeacoffee.com/button-api/?text=Buy%20me%20a%20coffee&emoji=&slug=joonkeat&button_colour=FFDD00&font_colour=000000&font_family=Cookie&outline_colour=000000&coffee_colour=ffffff" alt="Buy me a coffee" /></a>
</p>

## License

MIT

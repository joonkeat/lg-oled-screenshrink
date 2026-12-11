# Changelog

All versions were developed and tested on an LG OLED55A1PTA running webOS 6.5.3.

## 2.8.3 — 2026-12-11

- **Magic Remote on webOS 4 (B9, C9): wait until the TV has settled** ([#5](https://github.com/joonkeat/lg-oled-screenshrink/issues/5), [#2](https://github.com/joonkeat/lg-oled-screenshrink/issues/2)). Restarting the display in the first minutes after power-on, while the remote is still being connected, left the pointer and buttons dead. Applying a few minutes later works fine. On webOS 4, ScreenShrink therefore:
  - applies your size at boot **3 minutes after power-on**, instead of after about 10 seconds;
  - asks you to wait if you press **Apply** within the first 3 minutes, and tells you how long.

  Thanks to @mischaw78-eng and @bastiHST90 for the testing that pinned this down.
- Removed `screenshrink.sh input-reset` from 2.8.2. Restarting the remote's input services made things worse, not better.

## 2.8.2 — 2026-12-09

- **Known issue on webOS 4 (B9, C9):** right after you apply a size, the Magic Remote pointer can get stuck in the top-left corner, and the Home button can stop responding ([#5](https://github.com/joonkeat/lg-oled-screenshrink/issues/5), [#2](https://github.com/joonkeat/lg-oled-screenshrink/issues/2)). The shrink itself is fine: turning the TV off and on again with the remote brings the pointer back, and the shrink stays. It looks like the remote's input service doesn't reconnect when ScreenShrink restarts the display.
- New `screenshrink.sh input-reset` command for webOS 4: reconnects the remote's input services without turning the TV off. It helps us find the right fix to build in.
- The TV report now lists the remote input services, and no longer prints a harmless error when a process exits while the report is being collected.

## 2.8.1 — 2026-12-09

- **Home button works again on webOS 4 (B9, C9)** while the picture is shrunk ([#2](https://github.com/joonkeat/lg-oled-screenshrink/issues/2)). On webOS 4, ScreenShrink wraps LG's home screen layout in its own, and LG's layout was no longer receiving key presses, including Home. The wrapper now hands keyboard focus to LG's layout. Thanks to @bastiHST90 for reporting it.
- The TV report now includes the Homebrew Channel failsafe state and recent display-related messages from the system log, to help with problems that happen during start-up.

## 2.8.0 — 2026-12-07

- **New app ID: `com.joonkeat.screenshrink`** (was `org.homebrew.screenshrink`), ready for the Homebrew Channel catalogue.
  - **Upgrading:** install 2.8.0 and open it once. It takes over the boot hook automatically. Your settings are kept, because both versions share the same settings folder.
  - A **Remove old ScreenShrink** button appears while the old app is still installed. It stops the old service and uninstalls the old app.
- Sharper app icons, plus a 512×512 icon for the catalogue.
- Each build now also writes the Homebrew Channel manifest (`com.joonkeat.screenshrink.manifest.json`), with the `.ipk` hash filled in automatically.

## 2.7.1 — 2026-12-07

- **Fixed upgrading from 2.6.0 on webOS 4.** After 2.6.0, the display program can still be running with 2.6.0's size setting, which webOS 4 ignores. 2.7.0 mistook that for "already shrunk" and skipped the restart, so pressing Apply with the same border did nothing until a reboot. On webOS 4, ScreenShrink now only counts the picture as shrunk when its own wrapper is in use. Found from a B9 TV report by @LePovType64.

## 2.7.0 — 2026-12-07

- **Shrinking now works on webOS 4 (2019 models such as B9 and C9)** ([#2](https://github.com/joonkeat/lg-oled-screenshrink/issues/2), [#4](https://github.com/joonkeat/lg-oled-screenshrink/pull/4)). The webOS 4 display program ignores every size setting, which is why 2.6.0 restarted the screen but nothing changed. ScreenShrink now points it at a small wrapper layout that loads LG's own layout, scaled into the smaller area with black bars around it. It only lives in memory, so a power cycle always brings back the normal picture. Verified on an LG B9 (webOS 4.10.2): home, menus and HDMI video all shrink. Thanks to @theobch for finding this and contributing the fix.
- Removed the 2.6.0 approach of passing a size variable on webOS 4, which turned out to have no effect.
- `upstart-test.sh` now tests the new method on webOS 4 TVs: it shows the edge ruler at 90% for 20 seconds, then restores the normal picture.

## 2.6.0 — 2026-12-05

- **Experimental support for webOS 4 (2019 models such as C9 and B9)** ([#2](https://github.com/joonkeat/lg-oled-screenshrink/issues/2)). On webOS 4 the display system never reads the saved size, which is why changing the border did nothing on a C9. ScreenShrink now hands the size straight to the display system when it restarts it. Nothing on the system partition is changed, and it's undone by a power cycle. Thanks to @bastiHST90 for the detailed TV report from a C9.
- ScreenShrink now recognises the webOS 4 display program (`surface-manager-starfish`), so it no longer reports "display process not identifiable".
- New `upstart-test.sh` for webOS 3/4 owners: tries three ways of setting the size and shows the edge ruler after each, then restores the normal picture. It's included in the app, so it runs over SSH without copying anything.
- The TV report now checks which size settings the display program actually understands, and no longer times out reading the saved size on older TVs.

## 2.5.1 — 2026-12-03

- **New TV report for bug reports.** *Diagnostics* in the app (or `collect-info.sh` over SSH) now gathers everything that differs between webOS versions: firmware, init system, how the display process is started, available services, ScreenShrink's settings and log. It saves it to `/tmp/screenshrink-info.txt` with personal details (serial number, MAC/IP addresses, device IDs) removed, so it's safe to attach to a GitHub issue.
- **Older webOS:** ScreenShrink now finds the display process by its name rather than one fixed path. If it still can't be identified, Apply carries on after a short wait instead of failing ([#2](https://github.com/joonkeat/lg-oled-screenshrink/issues/2)).
- New GitHub issue template that asks for the TV report.

## 2.5.0 — 2026-12-03

- **HDMI picture on webOS 5 (e.g. LG CX) now lands in the right place** ([#1](https://github.com/joonkeat/lg-oled-screenshrink/issues/1)). On some TVs, an HDMI input gets the shrunk size but stays stuck in the top-left corner. ScreenShrink now spots a correctly sized but misplaced video window and moves it into position. Thanks to @Mesyme for the detailed report and the fix.
- **Apply should now work on older webOS (e.g. 2019 B9 / webOS 4.x)** ([#2](https://github.com/joonkeat/lg-oled-screenshrink/issues/2)). ScreenShrink restarted the display with `systemctl`, which older webOS doesn't have. It now uses the right method for each webOS version and no longer waits for a file that older versions don't create. Waiting for confirmation from the reporter.
- If the TV keeps undoing a video window fix, ScreenShrink stops after a few tries instead of retrying forever.
- Diagnostics now show the webOS version and which init system the TV uses, to make bug reports easier.
- The SSH tools (`screenshrink.sh`, `lsm-test.sh`) work on older webOS too.

## 2.4.1 — 2026-12-02

- Tightened the spacing on the settings screen. With *Custom* edges selected, the *Hide* button was pushed off the bottom of the screen; everything now fits.
- Added screenshots, a full README and an MIT licence for the public release.

## 2.4.0 — 2026-11-01

- **YouTube video now stays inside the border.** The TV reports video window positions in 4K panel pixels but expects new positions in 1920×1080 screen pixels. ScreenShrink was sending 4K values, which the TV rejected. It now sends the right units.
- When a video window does need fixing, it's only corrected once. ScreenShrink steps in again only if the app resets it to full screen (after a seek, for example).
- Clearer log messages when a video window can't be moved.
- `screenshrink.sh video-test`: checks whether a playing app's video window can be moved.

## 2.3.0 — 2026-11-01

- New **Shrink streaming video** setting (on by default). Some streaming apps place their video full screen on their own, ignoring the shrink. ScreenShrink now watches for this and moves the video back inside the border.
- Turning the setting on or off takes effect immediately, without restarting the display.
- Netflix was confirmed to follow the shrink without any help.

## 2.2.0 — 2026-11-01

- **The *Keep / Revert* prompt now reliably appears after Apply.** Previously the TV's home screen could open on top of it, leaving nothing to press until the change reverted itself.
  - A TV system pop-up now asks *Keep* or *Revert*, whichever app is in front.
  - ScreenShrink also keeps reopening on the edge ruler until it's actually on screen.
- More time to decide: 45 seconds instead of 30.
- Pressing *Keep* on either the pop-up or the app now counts. The app no longer runs its own separate countdown.

## 2.1.0 — 2026-11-01

- **Fixed a large black gap on the right side of the screen.** When the shrunk size wasn't exactly 16:9, webOS pinned the picture to the left. ScreenShrink now always keeps 16:9, and the *Keep aspect ratio* option has been removed.
- `screenshrink.sh probe-app`: collects details about how a streaming app draws its picture, to help with troubleshooting.

## 2.0.0 — 2026-11-01

**The first version that actually shrinks the picture.**

- Found out how LG's display system works:
  - It reads its screen size only when it starts up.
  - The size is centred automatically, and the offset values shift it away from the centre.
- Applying a size now saves it and restarts the TV's display system. The screen goes black for about 10 seconds, then everything (home, menus, apps, live TV) is drawn inside the border.
- The size is applied automatically at every power-on.
- The background service now handles *Keep / Revert*, so a change is undone even if the app has closed.
- Picture sizes are rounded to even numbers so the picture centres cleanly.
- `screenshrink.sh` rewritten for checking, setting and resetting the size over SSH, including a quick `off` to restore full screen.

## 1.2.0 — 2026-10-31

- The app can open straight into a full-screen test pattern, so you can see the result after the display restarts instead of a black screen.
- New `lsm-test.sh` test script.
  - This is how we found that the display system reads its size only at startup, and only from the TV's config setting.
  - A later round of tests showed how the size and offset values behave.

## 1.1.0 — 2026-10-31

- **Test patterns:** solid colours and an *Edge ruler* with lines every 10 pixels, for measuring how deep the damage goes. Open them with the **yellow** button.
- The test pattern is shown behind the *Keep / Revert* prompt, so you can judge the edges before deciding.
- **Diagnostics** now runs a much deeper system check and saves it to a file you can share.

## 1.0.0 — 2026-10-31

First release.

- Settings screen driven by the remote, with these settings:
  - which edges to protect (top, bottom, top + bottom, all sides or custom)
  - border size in pixels, shown in millimetres too
  - a target screen size in inches
- Background service with root access through the Homebrew Channel, a start-at-boot option and a *Keep / Revert* safety prompt.
- `screenshrink.sh` for testing and recovery over SSH.
- **Known issue:** the size was saved correctly, but the picture didn't change, because the TV only reads the setting when its display system starts. Fixed in 2.0.0.

---
name: Something isn't working
about: Report a problem with ScreenShrink on your TV
title: "[Model / webOS version] Short description"
labels: bug
---

**TV model** (e.g. OLED55C1, OLED65B9):

**What happened?**
What you did, what you expected, and what you saw instead. Photos of the screen help a lot.

**Which inputs or apps are affected?** (home screen, live TV, HDMI, YouTube, Netflix, …)

**TV report (please attach — it's the quickest way to get this fixed)**

Either open ScreenShrink → **Diagnostics**, or run this over SSH:

```
sh /media/developer/apps/usr/palm/services/org.homebrew.screenshrink.service/collect-info.sh
```

Then copy the file to your computer and drag it into this issue:

```
scp root@<tv-ip>:/tmp/screenshrink-info.txt .
```

The report only reads information and removes personal details (serial number, MAC and IP addresses, device IDs) before saving.

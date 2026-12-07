#!/usr/bin/env python3
"""Build com.joonkeat.screenshrink_<ver>_all.ipk without the LG SDK.

ipk = ar archive: debian-binary, control.tar.gz, data.tar.gz
data paths:
  usr/palm/applications/<appId>/...
  usr/palm/services/<serviceId>/...
  usr/palm/packages/<appId>/packageinfo.json
"""
import io
import json
import os
import shutil
import tarfile
import time

ROOT = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.join(ROOT, "app")
SVC_DIR = os.path.join(ROOT, "service")
DIST = os.path.join(ROOT, "dist")


def draw_icon(size):
    """Draw the icon at 4x and scale down, for smooth edges at any size."""
    from PIL import Image, ImageDraw
    S = size * 4
    img = Image.new("RGBA", (S, S), (11, 12, 14, 255))
    d = ImageDraw.Draw(img)
    # outer panel
    d.rounded_rectangle([S * .08, S * .18, S * .92, S * .82], radius=S * .05,
                        outline=(90, 98, 110, 255), width=max(8, S // 40))
    # shrunk picture
    d.rounded_rectangle([S * .2, S * .29, S * .8, S * .71], radius=S * .03, fill=(60, 141, 188, 255))
    # inward arrows top/bottom
    c = (79, 179, 255, 255)
    head_len, head_half = S * .085, S * .065
    for y0, y1 in ((S * .08, S * .26), (S * .92, S * .74)):
        sign = 1 if y1 > y0 else -1
        base = y1 - sign * head_len
        # shaft stops where the head starts, so the tip stays sharp
        d.line([S * .5, y0, S * .5, base + sign * 2], fill=c, width=max(8, S // 30))
        d.polygon([(S * .5 - head_half, base), (S * .5 + head_half, base), (S * .5, y1)], fill=c)
    return img.resize((size, size), Image.LANCZOS)


def make_icons():
    for name, size in (("icon.png", 80), ("largeIcon.png", 130)):
        draw_icon(size).save(os.path.join(APP_DIR, name))
    # large icon for the Homebrew Channel catalogue
    os.makedirs(os.path.join(ROOT, "assets"), exist_ok=True)
    draw_icon(512).save(os.path.join(ROOT, "assets", "icon-512.png"))


def add_tree(tar, src, arc_prefix, exclude=()):
    for dirpath, dirnames, filenames in os.walk(src):
        dirnames.sort()
        rel = os.path.relpath(dirpath, src)
        arc_dir = arc_prefix if rel == "." else arc_prefix + "/" + rel.replace(os.sep, "/")
        add_dir(tar, arc_dir)
        for fn in sorted(filenames):
            if fn in exclude:
                continue
            full = os.path.join(dirpath, fn)
            with open(full, "rb") as f:
                add_bytes(tar, arc_dir + "/" + fn, f.read(), 0o755 if os.access(full, os.X_OK) else 0o644)


def _info(name, mode, typ=tarfile.REGTYPE, size=0):
    ti = tarfile.TarInfo(name)
    ti.mode = mode
    ti.uid, ti.gid = 0, 5000
    ti.uname, ti.gname = "root", "5000"
    ti.mtime = int(time.time())
    ti.type = typ
    ti.size = size
    return ti


_seen_dirs = set()


def add_dir(tar, name):
    parts = name.strip("./").split("/")
    for i in range(1, len(parts) + 1):
        p = "./" + "/".join(parts[:i])
        if p in _seen_dirs:
            continue
        _seen_dirs.add(p)
        tar.addfile(_info(p, 0o755, tarfile.DIRTYPE))


def add_bytes(tar, name, data, mode=0o644):
    name = "./" + name.strip("./") if not name.startswith("./") else name
    tar.addfile(_info(name, mode, size=len(data)), io.BytesIO(data))


def targz(builder):
    buf = io.BytesIO()
    _seen_dirs.clear()
    with tarfile.open(fileobj=buf, mode="w:gz", format=tarfile.GNU_FORMAT) as tar:
        builder(tar)
    return buf.getvalue()


def ar_archive(members):
    out = io.BytesIO()
    out.write(b"!<arch>\n")
    now = int(time.time())
    for name, data in members:
        hdr = "%-16s%-12d%-6d%-6d%-8s%-10d`\n" % (name, now, 0, 0, "100644", len(data))
        out.write(hdr.encode("ascii"))
        out.write(data)
        if len(data) % 2:
            out.write(b"\n")
    return out.getvalue()


def main():
    appinfo = json.load(open(os.path.join(APP_DIR, "appinfo.json")))
    services = json.load(open(os.path.join(SVC_DIR, "services.json")))
    app_id = appinfo["id"]
    version = appinfo["version"]
    svc_id = services["id"]
    assert svc_id.startswith(app_id), "service id must start with app id"
    assert "-" not in svc_id

    make_icons()
    # share the geometry module with the web app
    shutil.copyfile(os.path.join(SVC_DIR, "geometry.js"), os.path.join(APP_DIR, "geometry.js"))
    # bundle the SSH/probe tool so the root service can run the deep probe
    shutil.copyfile(os.path.join(ROOT, "tools", "screenshrink.sh"), os.path.join(SVC_DIR, "screenshrink.sh"))
    shutil.copyfile(os.path.join(ROOT, "tools", "collect-info.sh"), os.path.join(SVC_DIR, "collect-info.sh"))
    shutil.copyfile(os.path.join(ROOT, "tools", "upstart-test.sh"), os.path.join(SVC_DIR, "upstart-test.sh"))
    os.chmod(os.path.join(SVC_DIR, "screenshrink.sh"), 0o755)

    packageinfo = {"id": app_id, "version": version, "app": app_id, "services": [svc_id]}

    def data_builder(tar):
        tar.addfile(_info('./', 0o755, tarfile.DIRTYPE))
        add_tree(tar, APP_DIR, "usr/palm/applications/" + app_id)
        add_tree(tar, SVC_DIR, "usr/palm/services/" + svc_id)
        add_dir(tar, "usr/palm/packages/" + app_id)
        add_bytes(tar, "usr/palm/packages/%s/packageinfo.json" % app_id,
                  json.dumps(packageinfo, indent=2).encode())

    data = targz(data_builder)

    size_kb = 0
    for d in (APP_DIR, SVC_DIR):
        for dp, _, fns in os.walk(d):
            size_kb += sum(os.path.getsize(os.path.join(dp, f)) for f in fns)
    size_kb = size_kb // 1024 + 1

    control = (
        "Package: %s\nVersion: %s\nSection: misc\nPriority: optional\nArchitecture: all\n"
        "Installed-Size: %d\nMaintainer: homebrew <noreply@localhost>\n"
        "Description: ScreenShrink - shrink the whole picture to hide damaged panel edges\n"
        "webOS-Package-Format-Version: 2\nwebOS-Packager-Version: screenshrink-build/1.0\n"
    ) % (app_id, version, size_kb)

    ctl = targz(lambda tar: add_bytes(tar, "control", control.encode()))

    ipk = ar_archive([("debian-binary", b"2.0\n"), ("control.tar.gz", ctl), ("data.tar.gz", data)])
    os.makedirs(DIST, exist_ok=True)
    out = os.path.join(DIST, "%s_%s_all.ipk" % (app_id, version))
    with open(out, "wb") as f:
        f.write(ipk)
    print(out, len(ipk), "bytes")

    # Homebrew Channel manifest (attach to the GitHub release next to the .ipk)
    import hashlib
    manifest = {
        "id": app_id,
        "version": version,
        "type": "web",
        "title": appinfo["title"],
        "appDescription": "Hide damaged OLED panel edges by shrinking the picture",
        "iconUri": "https://raw.githubusercontent.com/joonkeat/lg-oled-screenshrink/main/assets/icon-512.png",
        "sourceUrl": "https://github.com/joonkeat/lg-oled-screenshrink",
        "rootRequired": True,
        "ipkUrl": os.path.basename(out),
        "ipkHash": {"sha256": hashlib.sha256(ipk).hexdigest()},
    }
    mpath = os.path.join(DIST, "%s.manifest.json" % app_id)
    with open(mpath, "w") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")
    print(mpath)


if __name__ == "__main__":
    main()

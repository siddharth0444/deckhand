// Renders assets/icon.svg to assets/icon.icns (the Mac app icon).
// Run with: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require("electron");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const assets = path.join(__dirname, "..", "assets");
const svg = fs.readFileSync(path.join(assets, "icon.svg"), "utf8");
const html = `<html><body style="margin:0;background:transparent">${svg}</body></html>`;

app.dock?.hide();
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1024, height: 1024, frame: false, transparent: true,
    webPreferences: { offscreen: true },
  });
  await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 300));
  const full = (await win.capturePage()).resize({ width: 1024, height: 1024, quality: "best" });

  const iconset = fs.mkdtempSync(path.join(os.tmpdir(), "deckhand-")) + "/icon.iconset";
  fs.mkdirSync(iconset);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = size * scale;
      const name = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
      fs.writeFileSync(path.join(iconset, name), full.resize({ width: px, height: px, quality: "best" }).toPNG());
    }
  }
  fs.writeFileSync(path.join(assets, "icon.png"), full.toPNG());
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", path.join(assets, "icon.icns")]);
  console.log("Wrote assets/icon.icns");
  app.quit();
});

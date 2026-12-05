# Development and releases

Work on a `feat/*` or `fix/*` branch and push it to run CI on Ubuntu, macOS and Windows. Once all three jobs pass, merge the branch into `main` locally and push `main`. Pull requests are optional.

CI also runs on pushes to `ci/*` and `docs/*`. Each platform runs Bun and the Python disk tests. The Windows job also installs and uninstalls the mod with Windows PowerShell 5.1 and PowerShell 7.

Before tagging, run the suite locally on macOS or Linux with `hc` and `herdr-app` on `PATH`. Confirm the real `hc` relay and native checker tests both pass. The GitHub runners skip those two tests.

```sh
HERDR_CHECK_BIN="$(command -v herdr-app)" bun test
```

To release, tag the merged commit on `main` (for example, `v0.1.0`) and push that tag. The release workflow runs the same CI against the tag. Once all three platforms pass, it publishes a GitHub Release with generated notes, a tarball, a ZIP and `SHA256SUMS.txt`. Download the three assets into one directory and run `shasum -a 256 -c SHA256SUMS.txt` to verify both archives.

To set the repository link image, open **Settings → General → Social preview → Edit → Upload an image** and select [assets/social-preview.png](assets/social-preview.png).

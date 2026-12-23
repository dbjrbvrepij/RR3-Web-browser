# Apply this package to RR2WEB from a phone

This package includes nested directories (`functions/`, `icons/`, and `tests/`). Uploading only the ZIP to GitHub does not publish those files. To avoid manually uploading every folder, add the one-time GitHub Actions helper below.

## A. Add the helper workflow (one time)

1. Open https://github.com/dbjrbvrepij/RR2WEB
2. Tap **Add file → Create new file**.
3. Set the filename to `.github/workflows/apply-royal-roll-package.yml`.
4. Paste the contents of the separate `apply-royal-roll-package.yml` helper file.
5. Commit the new file to `main`.

## B. Upload the package

1. Upload `RoyalRoll-Full-Platform.zip` to the repository root using **Add file → Upload files**.
2. Commit the ZIP to `main`.

## C. Run the helper

1. Open the repository's **Actions** tab.
2. Select **Apply Royal Roll full platform package**.
3. Tap **Run workflow**, select `main`, and run it.
4. When the run completes successfully, the workflow has extracted the package into the repository root and committed the source files. It removes the uploaded ZIP and the previous local-prototype ZIP.

The helper preserves `.github/` so the workflow does not delete itself. It does not delete unrelated root files.

## Important

The workflow only installs source files. It does not create a Firebase project, set Firebase secrets, deploy Cloud Functions, enable billing, or put private secrets in GitHub. Complete the steps in `SETUP.md` before testing online multiplayer.

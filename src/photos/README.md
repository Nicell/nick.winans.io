# Photos

Put photo folders here and run `npm run photos:generate` before building.

Example:

```text
src/photos/
  China/
    001-market.jpg
    002-train-platform.jpg
  Prague/
    001-old-town.jpg
```

Each first-level folder becomes a section on `/photos/`. File names are used for
default captions, so numbered prefixes are ignored.

Use `photos.overrides.json` to clean up EXIF labels or fill missing fields:

```json
{
  "cameraNames": {
    "SONY ILCE-5100": "Sony a5100"
  },
  "lensNames": {
    "18-50mm F2.8 DC DN | Contemporary 021": "Sigma 18-50mm f/2.8"
  },
  "photos": {
    "/src/photos/Barcelona/street.jpg": {
      "lens": "Sigma 18-50mm f/2.8",
      "focalLength": "50mm",
      "aperture": "f/2.8"
    }
  }
}
```

Set a per-photo field to `null` to remove it from the generated metadata.

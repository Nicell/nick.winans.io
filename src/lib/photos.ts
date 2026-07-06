import type { ImageMetadata } from "astro";
import placeholders from "../photos/photos.generated.json";

type PhotoPlaceholder = {
  thumbhash?: string;
  averageColor?: string;
};

type PhotoExif = {
  camera?: string;
  lens?: string;
  focalLength?: string;
  aperture?: string;
  shutterSpeed?: string;
  iso?: string;
  capturedAt?: string;
};

type PhotoGeneratedData = PhotoPlaceholder & {
  exif?: PhotoExif;
};

type PhotoModule = {
  default: ImageMetadata;
};

export type Photo = {
  id: string;
  slug: string;
  title: string;
  group: string;
  groupSlug: string;
  href: string;
  transitionName: string;
  path: string;
  image: ImageMetadata;
  aspectRatio: number;
  placeholder: PhotoPlaceholder;
  exif?: PhotoExif;
};

export type PhotoGroup = {
  title: string;
  slug: string;
  photos: Photo[];
};

const imageModules = import.meta.glob<PhotoModule>(
  "/src/photos/**/*.{jpg,jpeg,png,webp,avif}",
  { eager: true },
);

const photoDataMap = placeholders as Record<string, PhotoGeneratedData>;

function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function titleize(value: string) {
  return value
    .replace(/\.[^.]+$/, "")
    .replace(/^\d+[-_\s.]*/, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function getPhotos(): Photo[] {
  return Object.entries(imageModules)
    .map(([path, module]) => {
      const relativePath = path.replace(/^\/src\/photos\//, "");
      const [groupFolder, ...fileParts] = relativePath.split("/");
      const fileName = fileParts.join("/");
      const group = titleize(groupFolder);
      const groupSlug = slugify(groupFolder);
      const slug = slugify(fileName.replace(/\.[^.]+$/, ""));
      const image = module.default;
      const id = `${groupSlug}-${slug}`;
      const generatedData = photoDataMap[path] ?? {};

      return {
        id,
        slug,
        title: titleize(fileName),
        group,
        groupSlug,
        href: `/photos/${groupSlug}/${slug}/`,
        transitionName: `photo-${id}`,
        path,
        image,
        aspectRatio: image.width / image.height,
        placeholder: generatedData,
        exif: generatedData.exif,
      };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

export function getPhotoGroups(): PhotoGroup[] {
  const groups = new Map<string, PhotoGroup>();

  for (const photo of getPhotos()) {
    const group = groups.get(photo.groupSlug) ?? {
      title: photo.group,
      slug: photo.groupSlug,
      photos: [],
    };

    group.photos.push(photo);
    groups.set(photo.groupSlug, group);
  }

  return Array.from(groups.values()).sort(
    (a, b) =>
      getLatestCapturedAt(b.photos).localeCompare(getLatestCapturedAt(a.photos)) ||
      a.title.localeCompare(b.title),
  );
}

export function getPhoto(groupSlug: string, photoSlug: string) {
  return getPhotos().find(
    (photo) => photo.groupSlug === groupSlug && photo.slug === photoSlug,
  );
}

function getLatestCapturedAt(photos: Photo[]) {
  return photos.reduce(
    (latest, photo) =>
      photo.exif?.capturedAt && photo.exif.capturedAt > latest
        ? photo.exif.capturedAt
        : latest,
    "",
  );
}
